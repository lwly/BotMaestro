import { timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { isApiPath } from "../api-paths.js";

/** Host 必须是本机。DNS rebinding 会把攻击者的域名放进 Host。 */
export function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  let hostname = hostHeader.trim().toLowerCase();
  if (hostname.startsWith("[")) {
    const end = hostname.indexOf("]");
    hostname = end > 1 ? hostname.slice(1, end) : "";
  } else {
    hostname = hostname.replace(/:\d+$/, "");
  }
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/**
 * Fetch 里 Host 是禁止头，单测只能看到 URL。真实请求两者都在。
 * 任何一个不是 loopback 都拒绝。
 */
export function isLoopbackRequest(hostHeader: string | undefined, url: string): boolean {
  if (hostHeader && !isLoopbackHost(hostHeader)) return false;
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

function presentedToken(header: string | undefined, query: string | undefined): string {
  if (header) {
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match?.[1] ?? header.trim();
  }
  return query ?? "";
}

function allowsQueryToken(method: string, path: string): boolean {
  return (
    method === "GET" &&
    (path === "/engines/usage/stream" || /^\/sessions\/[^/]+\/events$/.test(path))
  );
}

function tokenMatches(expected: string, presented: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(presented);
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * 本机 Harness 能拉起 CLI。CORS 挡不住 no-cors POST，也不校验 Host。
 * 这里要求 Host 是 loopback，并且（令牌非空时）要求调用方带上启动时的随机令牌。
 * GET /health 和静态资源除外，页面本身才能把令牌注入给同源脚本。
 */
export function localGuard(apiToken: string): MiddlewareHandler {
  return async (c, next) => {
    if (!isLoopbackRequest(c.req.header("host"), c.req.url)) {
      return c.json(
        { error: { code: "FORBIDDEN", message: "仅允许本机访问" } },
        403,
      );
    }
    if (c.req.method === "OPTIONS") return next();
    const path = c.req.path;
    if (c.req.method === "GET" && path === "/health") return next();
    if (c.req.method === "GET" && !isApiPath(path)) return next();
    if (!apiToken) return next();
    const presented = presentedToken(
      c.req.header("authorization") ?? c.req.header("x-botmaestro-token"),
      allowsQueryToken(c.req.method, path) ? c.req.query("token") : undefined,
    );
    if (!tokenMatches(apiToken, presented)) {
      return c.json(
        { error: { code: "UNAUTHORIZED", message: "缺少本机访问令牌" } },
        401,
      );
    }
    return next();
  };
}
