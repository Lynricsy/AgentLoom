import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { transactionStorage } from '../../common/interceptors/tenant-transaction.interceptor';
import type { PurgeBlocker } from '../../common/utils/resource-purge.util';
import {
  AgentNotArchivedException,
  AgentPurgeBlockedException,
} from './agent-definition.exceptions';
import { AgentPurgeService } from './agent-purge.service';

const AGENT_ID = '01a27851-0d1a-7208-b630-7d59ade48c2f';
const TENANT_ID = '01a2782b-5c78-7154-a9be-0653bda906a7';

function agentRow(status: string) {
  return [
    { id: AGENT_ID, tenant_id: TENANT_ID, name: '智能客服·小星', status },
  ];
}

describe('AgentPurgeService', () => {
  let db: { execute: ReturnType<typeof vi.fn> };
  let service: AgentPurgeService;
  let afterCommitHooks: Array<() => Promise<void>>;

  beforeEach(() => {
    db = { execute: vi.fn() };
    service = new AgentPurgeService(db as never);
    afterCommitHooks = [];
  });

  function purgeInTransaction() {
    return transactionStorage.run({ db: db as never, afterCommitHooks }, () =>
      service.purge(AGENT_ID, 'user-1'),
    );
  }

  it('未归档的 Agent 拒绝彻底删除，不做任何删除', async () => {
    db.execute.mockResolvedValueOnce(agentRow('published'));

    await expect(purgeInTransaction()).rejects.toBeInstanceOf(
      AgentNotArchivedException,
    );
    expect(db.execute).toHaveBeenCalledTimes(1);
  });

  it('仍被使用时返回 409，detail 列出依赖名称与运行态数量，blockers 原样带出', async () => {
    const graphBlockers: PurgeBlocker[] = [
      { kind: 'workflow', id: 'wf-1', name: '客服工单智能分诊' },
      { kind: 'agent', id: 'agent-2', name: '首席助理' },
    ];
    const runtimeBlockers: PurgeBlocker[] = [
      { kind: 'sandbox', id: 'sb-1', name: '对话 A' },
      { kind: 'sandbox', id: 'sb-2', name: '对话 B' },
    ];
    db.execute
      .mockResolvedValueOnce(agentRow('archived'))
      .mockResolvedValueOnce(graphBlockers)
      .mockResolvedValueOnce(runtimeBlockers);

    const error = await purgeInTransaction().catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AgentPurgeBlockedException);
    const blocked = error as AgentPurgeBlockedException;
    expect(blocked.detail).toContain('工作流「客服工单智能分诊」');
    expect(blocked.detail).toContain('Agent「首席助理」');
    expect(blocked.detail).toContain('运行中的沙箱 2 个');
    expect(blocked.extensions).toEqual({
      blockers: [...graphBlockers, ...runtimeBlockers],
    });
    // 只做了查询：读定义 + 两类依赖
    expect(db.execute).toHaveBeenCalledTimes(3);
    expect(afterCommitHooks).toHaveLength(0);
  });

  it('请求用大写 UUID 时，依赖查找与删除都用库里的规范小写 ID，被引用时仍返回 409', async () => {
    db.execute
      .mockResolvedValueOnce(agentRow('archived'))
      .mockResolvedValueOnce([
        { kind: 'workflow', id: 'wf-1', name: '客服工单智能分诊' },
      ])
      .mockResolvedValueOnce([]);

    await expect(
      transactionStorage.run({ db: db as never, afterCommitHooks }, () =>
        service.purge(AGENT_ID.toUpperCase(), 'user-1'),
      ),
    ).rejects.toBeInstanceOf(AgentPurgeBlockedException);

    const dialect = new PgDialect();
    const [graphQuery, runtimeQuery] = db.execute.mock.calls
      .slice(1)
      .map(([query]) => dialect.sqlToQuery(query as SQL));
    expect(graphQuery?.params).toContain(AGENT_ID);
    expect(graphQuery?.params).not.toContain(AGENT_ID.toUpperCase());
    expect(runtimeQuery?.params).not.toContain(AGENT_ID.toUpperCase());
  });

  it('无依赖时删除 ACP 会话与定义行', async () => {
    db.execute
      .mockResolvedValueOnce(agentRow('archived'))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValue([]);

    await purgeInTransaction();

    // 读定义、两类依赖、删 ACP 会话、删定义
    expect(db.execute).toHaveBeenCalledTimes(5);
  });
});
