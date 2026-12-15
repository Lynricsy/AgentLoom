import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { registerAfterCommitHook } from '../../common/interceptors/tenant-transaction.context';
import { getTenantDb } from '../../common/providers/tenant-aware-db.provider';
import {
  findGraphReferenceBlockers,
  type PurgeBlocker,
} from '../../common/utils/resource-purge.util';
import type { DrizzleDB } from '../../database/database.module';
import { DRIZZLE } from '../../database/database.module';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { generatedImageStorageKeyPattern } from '../builtin-tools/generated-image-storage.util';
import {
  AgentNotArchivedException,
  AgentNotFoundException,
  AgentPurgeBlockedException,
} from './agent-definition.exceptions';

/** 仍持有运行时资源的沙箱会话状态：删掉会话行后这些 VM 无法再被回收 */
const LIVE_SANDBOX_STATUSES = sql`('creating', 'ready', 'busy', 'stopping')`;

/**
 * 彻底删除已归档的 Agent。
 *
 * 只对已归档 Agent 开放；仍被未归档的工作流 / Agent / 可复用块引用、绑定了生成应用、
 * 或还有运行中的沙箱 / 团队 / API 调用时拒绝（409，`blockers` 列出依赖）。
 * 删除定义行后由外键级联清掉版本、对话与消息、API Key、分享、团队成员记录；
 * 无外键的 ACP 会话快照显式删除；对话中内置生图工具写入对象存储的图片在事务提交后删除。
 */
@Injectable()
export class AgentPurgeService {
  private readonly logger = new Logger(AgentPurgeService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly storageService: StorageService,
  ) {}

  async purge(agentId: string, userId: string): Promise<void> {
    const db = getTenantDb(this.db);

    // 行锁：与编辑 / 发布的 UPDATE 互斥，提交后它们看到行已不存在
    const [agent] = await db.execute<{
      id: string;
      tenant_id: string;
      name: string;
      status: string;
    }>(sql`
      SELECT id::text, tenant_id::text, name, status::text
      FROM agent_definitions
      WHERE id = ${agentId}
      FOR UPDATE
    `);

    if (!agent) {
      throw new AgentNotFoundException(agentId);
    }
    if (agent.status !== 'archived') {
      throw new AgentNotArchivedException(agentId);
    }

    const blockers = [
      ...(await findGraphReferenceBlockers(db, agentId)),
      ...(await this.findRuntimeBlockers(db, agentId)),
    ];
    if (blockers.length > 0) {
      throw new AgentPurgeBlockedException(agent.name, blockers);
    }

    const imageKeys = await db.execute<{ key: string }>(sql`
      SELECT DISTINCT (regexp_matches(
        m.content || ' ' || coalesce(m.tool_calls::text, '') || ' ' ||
          coalesce(m.tool_results::text, '') || ' ' || coalesce(m.metadata::text, ''),
        ${generatedImageStorageKeyPattern(agent.tenant_id)},
        'g'
      ))[1] AS key
      FROM agent_messages m
      JOIN agent_conversations c ON c.id = m.conversation_id
      WHERE c.agent_definition_id = ${agentId}
    `);

    await db.execute(
      sql`DELETE FROM acp_conversation_sessions WHERE agent_id = ${agentId}`,
    );
    await db.execute(sql`DELETE FROM agent_definitions WHERE id = ${agentId}`);

    registerAfterCommitHook(() =>
      this.deleteStoredObjects(
        agentId,
        imageKeys.map((row) => row.key),
      ),
    );

    this.logger.log(
      JSON.stringify({
        action: 'agent_purged',
        agentId,
        userId,
        generatedImages: imageKeys.length,
      }),
    );
  }

  private async findRuntimeBlockers(
    db: Pick<DrizzleDB, 'execute'>,
    agentId: string,
  ): Promise<PurgeBlocker[]> {
    return db.execute<PurgeBlocker>(sql`
      SELECT 'generated_app' AS kind, g.id::text AS id, g.app_name AS name
      FROM generated_apps g
      WHERE g.agent_definition_id = ${agentId}
      UNION ALL
      SELECT 'sandbox', s.id::text, coalesce(c.title, '')
      FROM sandbox_sessions s
      JOIN agent_conversations c ON c.id = s.agent_conversation_id
      WHERE c.agent_definition_id = ${agentId}
        AND s.status IN ${LIVE_SANDBOX_STATUSES}
      UNION ALL
      SELECT 'api_run', r.id::text, coalesce(c.title, '')
      FROM agent_api_runs r
      JOIN agent_conversations c ON c.id = r.conversation_id
      WHERE c.agent_definition_id = ${agentId}
        AND r.status IN ('queued', 'running')
      UNION ALL
      SELECT DISTINCT 'team_run', tr.id::text, ''
      FROM team_runs tr
      JOIN team_members tm ON tm.team_run_id = tr.id
      WHERE tm.agent_definition_id = ${agentId}
        AND tr.status = 'running'
    `);
  }

  /** 数据库行已提交删除；对象删除失败只留下孤儿文件，记录后不影响删除结果 */
  private async deleteStoredObjects(
    agentId: string,
    keys: string[],
  ): Promise<void> {
    for (const key of keys) {
      try {
        await this.storageService.delete(key);
      } catch (error) {
        this.logger.error(
          `Agent ${agentId} 彻底删除后清理生成图片失败：${key}`,
          error instanceof Error ? error.stack : error,
        );
      }
    }
  }
}
