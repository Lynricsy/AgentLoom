/**
 * OpenCode 网关（Zen / Go，`opencode.ai`）要求对话请求携带会话 ID，缺失时直接返回
 * `MissingSessionID`。它识别 `x-opencode-session` 以及 pi-ai 会话亲和头
 * （`x-session-affinity`），embedding 与 decision 请求不需要。
 */
export const OPENCODE_SESSION_HEADER = 'x-opencode-session';

const OPENCODE_PROVIDER_SLUGS = new Set(['opencode', 'opencode-go']);
const OPENCODE_HOST = 'opencode.ai';

export function isOpenCodeGateway(
  providerSlug: string,
  baseUrl?: string | null,
): boolean {
  if (OPENCODE_PROVIDER_SLUGS.has(providerSlug)) {
    return true;
  }
  if (!baseUrl) {
    return false;
  }
  try {
    const { hostname } = new URL(baseUrl);
    return (
      hostname === OPENCODE_HOST || hostname.endsWith(`.${OPENCODE_HOST}`)
    );
  } catch {
    return false;
  }
}
