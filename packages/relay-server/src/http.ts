import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { makeRelayFrame } from "@botmaestro/protocol";
import type { PairingRecord } from "./pairing.js";
import { RelayError, type RelayStore } from "./store.js";

/**
 * REST（仅 2 个常规端点 + 解绑，TECH §3.4）：
 * - GET  /health           { ok, devices, online }
 * - POST /devices/enroll   电脑凭登记令牌预先登记（hello 不再自动开户）
 * - POST /pairing/claim    手机换 token（限流；不返回内容密钥）
 * - POST /binding/unbind   手机主动解绑（凭 mobileToken 鉴权；U3 的自助撤销口）
 */

export function createRelayHttpHandler(
  store: RelayStore,
  enrollToken = "",
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    void handleRequest(store, enrollToken, req, res).catch((err: unknown) => {
      if (err instanceof RelayError) {
        respondError(res, err.status, err.code, err.message);
        return;
      }
      respondError(res, 500, "INTERNAL", "服务器内部错误");
      console.error(err);
    });
  };
}

async function handleRequest(
  store: RelayStore,
  enrollToken: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const route = `${req.method ?? "GET"} ${url.pathname}`;

  // CORS：手机 Web 端（如 localhost:8081）跨端口调用 REST；WebSocket 不受同源策略限制
  if (req.headers.origin) {
    res.setHeader("access-control-allow-origin", req.headers.origin);
    res.setHeader("vary", "Origin");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (route === "GET /health") {
    const stats = store.stats();
    respondJson(res, 200, {
      ok: true,
      devices: stats.devices,
      online: stats.online,
      mobiles: stats.mobiles,
    });
    return;
  }

  if (route === "POST /devices/enroll") {
    const body = await readJsonBody(req);
    const presented = typeof body.enrollToken === "string" ? body.enrollToken : "";
    if (!enrollToken || !safeEqual(enrollToken, presented)) {
      throw new RelayError("UNAUTHORIZED", "登记令牌无效", 401);
    }
    const deviceId = typeof body.deviceId === "string" ? body.deviceId.trim() : "";
    const deviceToken = typeof body.deviceToken === "string" ? body.deviceToken : "";
    const deviceName =
      typeof body.deviceName === "string" && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 50)
        : "电脑端";
    if (!deviceId || !/^[0-9a-f]{64}$/.test(deviceToken)) {
      throw new RelayError("VALIDATION", "设备凭据不合法", 400);
    }
    if (!store.enroll(deviceId, deviceToken, deviceName)) {
      throw new RelayError("UNAUTHORIZED", "该设备已登记，令牌不匹配", 401);
    }
    respondJson(res, 200, { ok: true });
    return;
  }

  if (route === "POST /pairing/claim") {
    const ip = claimClientIp(req);
    if (!store.allowClaim(ip)) {
      throw new RelayError("VALIDATION", "配对尝试过于频繁，请稍后再试", 429);
    }
    const body = await readJsonBody(req);
    const code = typeof body.code === "string" ? body.code : "";
    const deviceName =
      typeof body.deviceName === "string" && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 50)
        : "我的手机";
    if (!/^\d{6}$/.test(code)) {
      throw new RelayError("VALIDATION", "配对码须为 6 位数字", 400);
    }
    // claim（一次性消费 + 过期校验）
    const claimed = store.claimCode(code, deviceName);
    // 通知电脑端新手机绑定成功（desktop 在线时送达）
    store.routeToDesktop(
      claimed.deviceId,
      makeRelayFrame({
        kind: "pairing.claimed",
        mobileId: claimed.mobileId,
        deviceName,
      }),
    );
    respondJson(res, 200, {
      mobileToken: claimed.mobileToken,
      deviceId: claimed.deviceId,
      deviceName: claimed.deviceName,
    });
    return;
  }

  if (route === "POST /binding/unbind") {
    const body = await readJsonBody(req);
    const token = typeof body.mobileToken === "string" ? body.mobileToken : "";
    const mobile = token ? store.mobileByToken(token) : null;
    if (!mobile) {
      throw new RelayError("UNAUTHORIZED", "令牌无效或已解绑", 401);
    }
    const deviceId = mobile.boundDeviceId;
    store.unbindMobile(mobile.mobileId);
    store.routeToDesktop(
      deviceId,
      makeRelayFrame({ kind: "mobile.unbound", mobileId: mobile.mobileId }),
    );
    respondJson(res, 200, { ok: true });
    return;
  }

  respondError(res, 404, "NOT_FOUND", "接口不存在");
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
    if (chunks.reduce((n, c) => n + c.length, 0) > 64 * 1024) {
      throw new RelayError("VALIDATION", "请求体过大", 413);
    }
  }
  try {
    const raw = Buffer.concat(chunks).toString("utf8") || "{}";
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    throw new RelayError("VALIDATION", "请求体不是合法 JSON", 400);
  }
}

/**
 * 直连用套接字地址。只有对端是本机（前面挂了本机 TLS 反代）才信 X-Forwarded-For，
 * 否则客户端可以自己填这个头绕过按 IP 的限额。
 */
export function claimClientIp(req: IncomingMessage): string {
  const remote = normalizeIp(req.socket.remoteAddress ?? "");
  if (isLoopbackIp(remote)) {
    const header = req.headers["x-forwarded-for"];
    const raw = Array.isArray(header) ? header[0] : header;
    const first = raw?.split(",")[0]?.trim();
    if (first) return normalizeIp(first);
  }
  return remote || "unknown";
}

function normalizeIp(raw: string): string {
  return raw.replace(/^::ffff:/i, "");
}

function isLoopbackIp(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1";
}

function safeEqual(expected: string, presented: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(presented);
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function respondJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function respondError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  respondJson(res, status, { error: { code, message } });
}

/** pairing.created 登记（ws 层复用，保持类型收敛）。 */
export function acceptPairingFromFrame(
  store: RelayStore,
  record: PairingRecord,
): void {
  store.acceptPairingCode(record);
}
