import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { getTenantDb } from '../../common/providers/tenant-aware-db.provider';
import {
  findGraphReferenceBlockers,
  type PurgeBlocker,
} from '../../common/utils/resource-purge.util';
import type { DrizzleDB } from '../../database/database.module';
import { DRIZZLE } from '../../database/database.module';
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
 * 无外键的 ACP 会话快照显式删除。
 *
 * 对象存储中的生成图片不删除：其键前缀是每轮随机的运行会话 ID，没有任何持久化的归属记录；
 * 消息里出现的图片链接可能引用的是别的对话 / 执行产出的图片，按文本反查删除会误删他处仍在用的原图。
 */
@Injectable()
export class AgentPurgeService {
  private readonly logger = new Logger(AgentPurgeService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async purge(requestedId: string, userId: string): Promise<void> {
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
      WHERE id = ${requestedId}
      FOR UPDATE
    `);

    if (!agent) {
      throw new AgentNotFoundException(requestedId);
    }
    // 请求里的 UUID 可能是大写（uuid 列比较不区分大小写），之后的文本查找与删除一律用库里的规范小写形式
    const agentId = agent.id;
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

    await db.execute(
      sql`DELETE FROM acp_conversation_sessions WHERE lower(agent_id) = ${agentId}`,
    );
    await db.execute(sql`DELETE FROM agent_definitions WHERE id = ${agentId}`);

    this.logger.log(
      JSON.stringify({ action: 'agent_purged', agentId, userId }),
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
}
