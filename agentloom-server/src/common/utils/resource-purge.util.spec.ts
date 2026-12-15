import { describe, expect, it } from 'vitest';
import { formatPurgeBlockers, type PurgeBlocker } from './resource-purge.util';

describe('formatPurgeBlockers', () => {
  it('同类依赖合并，超过 5 个只列前 5 个并给出总数', () => {
    const workflows: PurgeBlocker[] = Array.from({ length: 7 }, (_, i) => ({
      kind: 'workflow',
      id: `wf-${i}`,
      name: `流程${i + 1}`,
    }));

    expect(
      formatPurgeBlockers([
        ...workflows,
        { kind: 'execution', id: 'e-1', name: '' },
      ]),
    ).toBe(
      '工作流「流程1」「流程2」「流程3」「流程4」「流程5」 等 7 个；进行中的执行 1 个',
    );
  });
});
