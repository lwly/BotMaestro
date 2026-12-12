/** remote account/sync 的 baseUrl 归一化；生产只允许 HTTPS，本机开发允许 loopback HTTP。 */
export function normalizeRemoteBaseUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("BOTMAESTRO_SYNC_BASE_URL 不是合法 URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("BOTMAESTRO_SYNC_BASE_URL 只支持 http(s)");
  }
  if (url.username || url.password) {
    throw new Error("BOTMAESTRO_SYNC_BASE_URL 不允许内嵌用户名或密码");
  }
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol === "http:" && !loopback) {
    throw new Error("非本机 remote 同步必须使用 HTTPS");
  }
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}
