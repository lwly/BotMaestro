/** Harness HTTP 前缀。鉴权（local-guard）和静态页回退（static-ui）共用这一份。 */
export const API_PREFIXES = [
  "/projects",
  "/sessions",
  "/bots",
  "/skills",
  "/mcp-servers",
  "/teams",
  "/engines",
  "/tasks",
  "/schedules",
  "/transcripts",
  "/approvals",
  "/turns",
  "/settings",
  "/mobile",
  "/account",
  "/sync",
  "/health",
  "/openapi.json",
  "/relay",
] as const;

export function isApiPath(path: string): boolean {
  return API_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
