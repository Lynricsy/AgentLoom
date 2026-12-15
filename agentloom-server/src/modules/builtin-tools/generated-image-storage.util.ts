/**
 * 内置生图工具产出的图片在对象存储中的键：`tenants/<租户>/generated-images/<运行会话>/<文件>`。
 * 运行会话 ID 每轮随机生成、不落库，删除对话或执行时只能从消息 / 步骤结果里出现的键反查。
 */
export function buildGeneratedImageStorageKey(
  tenantId: string,
  sessionId: string,
  fileName: string,
): string {
  return `tenants/${tenantId}/generated-images/${sessionId}/${fileName}`;
}

/**
 * 匹配某租户生成图片键的 POSIX 正则（供 PostgreSQL `regexp_matches` 使用，第 1 个捕获组为完整键）。
 * 键段只含 `[A-Za-z0-9._-]`，预签名 URL 的查询串、Markdown 括号、JSON 引号都不会被吞进去。
 */
export function generatedImageStorageKeyPattern(tenantId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) {
    throw new Error(`非法租户 ID：${tenantId}`);
  }
  return `(tenants/${tenantId}/generated-images/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+)`;
}
