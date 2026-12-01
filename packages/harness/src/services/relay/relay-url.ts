/** 本机可以用 ws://；远程中转必须是 wss://。 */
export function isRelayUrlAllowed(raw: string): boolean {
  try {
    const url = new URL(raw);
    const loopback =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "::1";
    if (url.protocol === "wss:") return true;
    return url.protocol === "ws:" && loopback;
  } catch {
    return false;
  }
}
