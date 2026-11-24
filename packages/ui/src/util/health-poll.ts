/** Interval for `/health` retries after disconnect (SSE error or cold start). */
export const HEALTH_RECONNECT_MS = 3000;

export function isHarnessReachable(health: { ok: boolean }): boolean {
  return health.ok === true;
}
