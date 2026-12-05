/**
 * 端口冲突（EADDRINUSE）探测与身份校验：
 * - /health 探活（免令牌）判断占用者是否 Harness；
 * - 带本进程令牌调需鉴权轻端点，确认是「同一信任实例」；
 *   防止孤儿 harness（旧 token）或恰好 /health 200 的无关服务被误静默复用，
 *   导致 renderer 全量 401 假死。
 * 独立成模块以便单测（main.ts 顶层会执行 main()，不可被测试 import）。
 */

/** sysexits.h EX_CONFIG：端口被非同信任实例占用时的专用退出码。 */
export const EXIT_PORT_OCCUPIED = 78;

/**
 * 探测 host:port 上是否已有健康的 Harness 实例（GET /health 返回 2xx）。
 * /health 在 localGuard 中豁免令牌，无需鉴权即可探测。
 */
export async function probeExistingHarness(
  host: string,
  port: number,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(`http://${host}:${port}/health`, {
      signal: AbortSignal.timeout(3_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 身份校验：带本进程令牌调一个需鉴权的轻端点（GET /engines/status），
 * 确认占用者持有相同的 BOTMAESTRO_API_TOKEN。
 */
export async function probeAuthorizedEndpoint(
  host: string,
  port: number,
  apiToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!apiToken) return false;
  try {
    const res = await fetchImpl(`http://${host}:${port}/engines/status`, {
      headers: { "x-botmaestro-token": apiToken },
      signal: AbortSignal.timeout(3_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
