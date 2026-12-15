import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { registerAfterCommitHook } from '../../common/interceptors/tenant-transaction.context';
import { getTenantDb } from '../../common/providers/tenant-aware-db.provider';
import { RedisCacheService } from '../../common/redis/redis-cache.service';
import {
  findGraphReferenceBlockers,
  type PurgeBlocker,
} from '../../common/utils/resource-purge.util';
import type { DrizzleDB } from '../../database/database.module';
import { DRIZZLE } from '../../database/database.module';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { generatedImageStorageKeyPattern } from '../builtin-tools/generated-image-storage.util';
import {
  WorkflowNotArchivedException,
  WorkflowNotFoundException,
  WorkflowPurgeBlockedException,
} from './workflow-version.exceptions';
import { buildWorkflowPublishedCacheKey } from './workflow-version.service';

/** 仍持有运行时资源的沙箱会话状态：删掉会话行后这些 VM 无法再被回收 */
const LIVE_SANDBOX_STATUSES = sql`('creating', 'ready', 'busy', 'stopping')`;

/**
 * 彻底删除已归档的工作流。
 *
 * 只对已归档工作流开放；仍被未归档的工作流 / Agent / 可复用块引用、绑定了生成应用、
 * 有上架中或审核中的市场条目、或还有进行中的执行 / 运行中的沙箱时拒绝（409，`blockers` 列出依赖）。
 * 删除定义行后由外键级联清掉版本、执行与步骤、触发器、分享、介入策略、优化提案与已下架的市场条目；
 * 执行中内置生图工具写入对象存储的图片在事务提交后删除。
 */
@Injectable()
export class WorkflowPurgeService {
  private readonly logger = new Logger(WorkflowPurgeService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly storageService: StorageService,
    private readonly redisCacheService: RedisCacheService,
  ) {}

  async purge(workflowId: string, userId: string): Promise<void> {
    const db = getTenantDb(this.db);

    // 行锁：与编辑 / 发布的 UPDATE 互斥，提交后它们看到行已不存在
    const [workflow] = await db.execute<{
      id: string;
      tenant_id: string;
      name: string;
      status: string;
    }>(sql`
      SELECT id::text, tenant_id::text, name, status::text
      FROM workflow_definitions
      WHERE id = ${workflowId}
      FOR UPDATE
    `);

    if (!workflow) {
      throw new WorkflowNotFoundException(workflowId);
    }
    if (workflow.status !== 'archived') {
      throw new WorkflowNotArchivedException(workflowId);
    }

    const blockers = [
      ...(await findGraphReferenceBlockers(db, workflowId)),
      ...(await this.findRuntimeBlockers(db, workflowId)),
    ];
    if (blockers.length > 0) {
      throw new WorkflowPurgeBlockedException(workflow.name, blockers);
    }

    const imageKeys = await db.execute<{ key: string }>(sql`
      SELECT DISTINCT (regexp_matches(
        coalesce(s.result::text, '') || ' ' || coalesce(s.checkpoint_data::text, ''),
        ${generatedImageStorageKeyPattern(workflow.tenant_id)},
        'g'
      ))[1] AS key
      FROM execution_steps s
      JOIN workflow_executions e ON e.id = s.execution_id
      WHERE e.workflow_definition_id = ${workflowId}
    `);

    await db.execute(
      sql`DELETE FROM workflow_definitions WHERE id = ${workflowId}`,
    );

    const tenantId = workflow.tenant_id;
    registerAfterCommitHook(async () => {
      await this.redisCacheService.del(
        buildWorkflowPublishedCacheKey(tenantId, workflowId),
      );
      await this.deleteStoredObjects(
        workflowId,
        imageKeys.map((row) => row.key),
      );
    });

    this.logger.log(
      JSON.stringify({
        action: 'workflow_purged',
        workflowId,
        userId,
        generatedImages: imageKeys.length,
      }),
    );
  }

  private async findRuntimeBlockers(
    db: Pick<DrizzleDB, 'execute'>,
    workflowId: string,
  ): Promise<PurgeBlocker[]> {
    return db.execute<PurgeBlocker>(sql`
      SELECT 'generated_app' AS kind, g.id::text AS id, g.app_name AS name
      FROM generated_apps g
      WHERE g.workflow_definition_id = ${workflowId}
      UNION ALL
      SELECT 'marketplace_listing', l.id::text, l.title
      FROM marketplace_listings l
      JOIN workflow_versions v ON v.id = l.workflow_version_id
      WHERE v.workflow_definition_id = ${workflowId}
        AND l.status IN ('pending_review', 'listed')
      UNION ALL
      SELECT 'execution', e.id::text, ''
      FROM workflow_executions e
      WHERE e.workflow_definition_id = ${workflowId}
        AND e.status IN ('pending', 'running', 'paused')
      UNION ALL
      SELECT 'sandbox', s.id::text, ''
      FROM sandbox_sessions s
      JOIN workflow_executions e ON e.id = s.execution_id
      WHERE e.workflow_definition_id = ${workflowId}
        AND s.status IN ${LIVE_SANDBOX_STATUSES}
    `);
  }

  /** 数据库行已提交删除；对象删除失败只留下孤儿文件，记录后不影响删除结果 */
  private async deleteStoredObjects(
    workflowId: string,
    keys: string[],
  ): Promise<void> {
    for (const key of keys) {
      try {
        await this.storageService.delete(key);
      } catch (error) {
        this.logger.error(
          `工作流 ${workflowId} 彻底删除后清理生成图片失败：${key}`,
          error instanceof Error ? error.stack : error,
        );
      }
    }
  }
}
