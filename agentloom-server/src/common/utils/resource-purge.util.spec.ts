import { describe, expect, it } from 'vitest';
import { formatPurgeBlockers, type PurgeBlocker } from './resource-purge.util';
import { generatedImageStorageKeyPattern } from '../../modules/builtin-tools/generated-image-storage.util';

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

describe('generatedImageStorageKeyPattern', () => {
  const tenantId = '01a2782b-5c78-7154-a9be-0653bda906a7';

  it('只捕获完整对象键，不吞掉预签名查询串、Markdown 括号与 JSON 引号', () => {
    const pattern = new RegExp(generatedImageStorageKeyPattern(tenantId), 'g');
    const text = `![图](https://minio/b/tenants/${tenantId}/generated-images/s-1/a1.png?X-Amz-Signature=x) {"storageKey":"tenants/${tenantId}/generated-images/s-2/b2.webp"} tenants/other-tenant/generated-images/s-3/c.png`;

    expect([...text.matchAll(pattern)].map((match) => match[1])).toEqual([
      `tenants/${tenantId}/generated-images/s-1/a1.png`,
      `tenants/${tenantId}/generated-images/s-2/b2.webp`,
    ]);
  });

  it('租户 ID 不是 UUID 时拒绝构造正则', () => {
    expect(() => generatedImageStorageKeyPattern("x' OR 1=1")).toThrow();
  });
});
