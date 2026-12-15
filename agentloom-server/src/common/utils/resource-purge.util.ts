import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../database/database.module';

/** 阻止彻底删除的依赖种类 */
export type PurgeBlockerKind =
  | 'workflow'
  | 'agent'
  | 'reusable_block'
  | 'generated_app'
  | 'marketplace_listing'
  | 'execution'
  | 'team_run'
  | 'api_run'
  | 'sandbox';

export type PurgeBlocker = {
  kind: PurgeBlockerKind;
  id: string;
  name: string;
};

type PurgeQueryClient = Pick<DrizzleDB, 'execute'>;

const KIND_LABELS: Record<PurgeBlockerKind, string> = {
  workflow: '工作流',
  agent: 'Agent',
  reusable_block: '可复用块',
  generated_app: '生成应用',
  marketplace_listing: '上架中或审核中的市场条目',
  execution: '进行中的执行',
  team_run: '运行中的团队',
  api_run: '进行中的 API 调用',
  sandbox: '运行中的沙箱',
};

/** 有名字的依赖逐个列名（最多 5 个），运行态依赖只报数量 */
const NAMED_KINDS = new Set<PurgeBlockerKind>([
  'workflow',
  'agent',
  'reusable_block',
  'generated_app',
  'marketplace_listing',
]);
const MAX_LISTED_NAMES = 5;

/**
 * 生成「仍被使用」的人类可读说明，例如：
 * `工作流「每日早报」「客服分诊」；运行中的沙箱 1 个`
 */
export function formatPurgeBlockers(blockers: readonly PurgeBlocker[]): string {
  const groups = new Map<PurgeBlockerKind, PurgeBlocker[]>();
  for (const blocker of blockers) {
    const group = groups.get(blocker.kind) ?? [];
    group.push(blocker);
    groups.set(blocker.kind, group);
  }

  return [...groups.entries()]
    .map(([kind, items]) => {
      const label = KIND_LABELS[kind];
      if (!NAMED_KINDS.has(kind)) {
        return `${label} ${items.length} 个`;
      }
      const names = items
        .slice(0, MAX_LISTED_NAMES)
        .map((item) => `「${item.name}」`)
        .join('');
      const rest =
        items.length > MAX_LISTED_NAMES ? ` 等 ${items.length} 个` : '';
      return `${label}${names}${rest}`;
    })
    .join('；');
}

/**
 * 查找仍在图里引用 `targetId` 的未归档工作流、未归档 Agent（草稿或已发布版本）与可复用块。
 * 节点引用 Agent 的字段名有多种（agentDefinitionId / selectedAgentId / 子 Agent 配置等），
 * UUID 全局唯一，按图 JSON 文本包含目标 ID 判定，不依赖具体字段名；两侧都转小写比较，
 * 图里或调用方写成大写的 UUID 也能命中。
 * 已归档的工作流 / Agent 不可再运行或编辑，不算依赖。
 */
export async function findGraphReferenceBlockers(
  db: PurgeQueryClient,
  rawTargetId: string,
): Promise<PurgeBlocker[]> {
  const targetId = rawTargetId.toLowerCase();
  return db.execute<PurgeBlocker>(sql`
    SELECT 'workflow' AS kind, w.id::text AS id, w.name AS name
    FROM workflow_definitions w
    LEFT JOIN workflow_versions v ON v.id = w.published_version_id
    WHERE w.status <> 'archived'
      AND w.id <> ${targetId}
      AND (strpos(lower(w.nodes::text), ${targetId}) > 0
        OR strpos(lower(coalesce(v.snapshot::text, '')), ${targetId}) > 0)
    UNION ALL
    SELECT 'agent', a.id::text, a.name
    FROM agent_definitions a
    LEFT JOIN agent_versions v ON v.id = a.published_version_id
    WHERE a.status <> 'archived'
      AND a.id <> ${targetId}
      AND (strpos(lower(a.nodes::text), ${targetId}) > 0
        OR strpos(lower(coalesce(v.snapshot::text, '')), ${targetId}) > 0)
    UNION ALL
    SELECT 'reusable_block', b.id::text, b.name
    FROM reusable_blocks b
    WHERE strpos(lower(b.definition::text), ${targetId}) > 0
    ORDER BY 1, 3
  `);
}
