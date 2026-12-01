import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  makeRelayFrame,
  type RelayEnvelope,
} from "@botmaestro/protocol";
import WebSocket from "ws";
import { createRelayServer, type RelayServerHandle } from "../src/main.js";

/**
 * relay-server 集成测试（补充覆盖，QA）：
 * - mobile.hello 鉴权失败（无效令牌）→ rpc.result id="" UNAUTHORIZED 并断开；
 * - 未鉴权连接的非 hello 帧被静默忽略；
 * - 配对码经 WSS pairing.created 签发 → 过期 claim 410；非法格式 400；
 * - REST 解绑后令牌立即失效（hello 被拒）；
 * - 桌面端上线 → 绑定手机收到 presence online:true；
 * - 多手机绑定同一设备：runtime / rpc.result 广播到全部在线手机；
 * - /health 统计 devices/online/mobiles。
 */

let handle: RelayServerHandle;
let base: string;
let port: number;

const TOKEN_A = "a".repeat(64);
const DEVICE_ID = "dev-qa-1";

interface Conn {
  ws: WebSocket;
  frames: RelayEnvelope[];
  wait(
    pred: (f: RelayEnvelope) => boolean,
    timeoutMs?: number,
  ): Promise<RelayEnvelope>;
  waitNone(ms?: number): Promise<void>;
  send(frame: Record<string, unknown>): void;
  close(): Promise<void>;
}

function connect(): Promise<Conn> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const frames: RelayEnvelope[] = [];
  interface Waiter {
    pred: (f: RelayEnvelope) => boolean;
    resolve: (f: RelayEnvelope) => void;
    timer: NodeJS.Timeout;
  }
  const waiters: Waiter[] = [];

  ws.on("message", (data) => {
    const frame = JSON.parse(data.toString()) as RelayEnvelope;
    frames.push(frame);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i]!;
      if (w.pred(frame)) {
        clearTimeout(w.timer);
        waiters.splice(i, 1);
        w.resolve(frame);
      }
    }
  });

  return new Promise((resolve, reject) => {
    ws.once("open", () => {
      resolve({
        ws,
        frames,
        wait: (pred, timeoutMs = 3000) => {
          const hit = frames.find(pred);
          if (hit) return Promise.resolve(hit);
          return new Promise<RelayEnvelope>((res, rej) => {
            const timer = setTimeout(
              () => rej(new Error("等待帧超时")),
              timeoutMs,
            );
            waiters.push({ pred, resolve: res, timer });
          });
        },
        waitNone: (ms = 300) =>
          new Promise<void>((res, rej) => {
            setTimeout(() => {
              if (frames.length > 0) {
                rej(new Error(`收到意外帧：${JSON.stringify(frames)}`));
              } else {
                res();
              }
            }, ms);
          }),
        send: (frame) => ws.send(JSON.stringify(frame)),
        close: () =>
          new Promise((res) => {
            ws.once("close", () => res());
            ws.close();
          }),
      });
    });
    ws.once("error", reject);
  });
}

async function openDesktop(deviceId = DEVICE_ID): Promise<Conn> {
  handle.store.enroll(deviceId, TOKEN_A, "QA电脑");
  const conn = await connect();
  conn.send(
    makeRelayFrame({
      kind: "desktop.hello",
      deviceId,
      deviceToken: TOKEN_A,
      deviceName: "QA电脑",
    }),
  );
  const ready = await conn.wait((f) => f.kind === "desktop.ready");
  expect((ready as { ok: boolean }).ok).toBe(true);
  return conn;
}

async function claimPhone(code: string, deviceName = "QA手机"): Promise<{
  mobileToken: string;
  deviceId: string;
}> {
  const res = await fetch(`${base}/pairing/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, deviceName }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { mobileToken: string; deviceId: string };
}

async function openMobile(token: string): Promise<Conn> {
  const conn = await connect();
  conn.send(makeRelayFrame({ kind: "mobile.hello", token }));
  const ready = await conn.wait((f) => f.kind === "mobile.ready");
  expect((ready as { deviceId: string }).deviceId).toBe(DEVICE_ID);
  return conn;
}

/** 辅助：经 WSS 签发配对码并完成 claim。 */
async function pairPhone(desktop: Conn, code: string): Promise<{
  mobileToken: string;
}> {
  desktop.send(
    makeRelayFrame({
      kind: "pairing.created",
      code,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      qrPayload: {
        relayUrl: `ws://127.0.0.1:${port}/ws`,
        deviceId: DEVICE_ID,
        code,
      },
    }),
  );
  await new Promise((r) => setTimeout(r, 50));
  return claimPhone(code);
}

beforeAll(async () => {
  handle = createRelayServer();
  await new Promise<void>((resolve) => {
    handle.server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = handle.server.address();
  if (addr && typeof addr === "object") {
    port = addr.port;
  } else {
    throw new Error("server address 失败");
  }
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await handle.close();
});

describe("WS 鉴权边界", () => {
  it("无效 mobileToken：回 rpc.result(id='') UNAUTHORIZED 且断开", async () => {
    const bad = await connect();
    bad.send(makeRelayFrame({ kind: "mobile.hello", token: "f".repeat(64) }));
    const frame = await bad.wait((f) => f.kind === "rpc.result");
    expect((frame as { id: string }).id).toBe("");
    expect((frame as { ok: boolean }).ok).toBe(false);
    expect(
      (frame as { error?: { code: string } }).error?.code,
    ).toBe("UNAUTHORIZED");
    // 服务端主动断开
    await new Promise<void>((resolve) => {
      if (bad.ws.readyState === WebSocket.CLOSED) return resolve();
      bad.ws.once("close", () => resolve());
    });
  });

  it("未鉴权连接的非 hello 帧被静默忽略，之后仍可完成 hello", async () => {
    const conn = await connect();
    // 未鉴权先发 rpc / runtime —— 应被忽略
    conn.send(
      makeRelayFrame({ kind: "rpc", id: "x-1", method: "bootstrap", params: {} }),
    );
    conn.send(
      makeRelayFrame({
        kind: "runtime",
        deviceId: DEVICE_ID,
        sessionId: "s",
        sseId: "1",
        event: { v: 1, type: "message.delta", threadId: "s", turnId: "t", delta: "x" },
      }),
    );
    await conn.waitNone(300);
    // 非法令牌 hello → 收到唯一帧 UNAUTHORIZED
    conn.send(makeRelayFrame({ kind: "mobile.hello", token: "0".repeat(64) }));
    const frame = await conn.wait((f) => f.kind === "rpc.result");
    expect(
      (frame as { error?: { code: string } }).error?.code,
    ).toBe("UNAUTHORIZED");
    await conn.close();
  });
});

describe("配对码签发与过期（经 WSS 真实链路）", () => {
  it("过期码 claim → 410 PAIRING_CODE_EXPIRED；非 6 位数字 → 400 VALIDATION", async () => {
    const desktop = await openDesktop();

    // 电脑端签发一个已过期的码（expiresAt 为过去时间）
    desktop.send(
      makeRelayFrame({
        kind: "pairing.created",
        code: "135790",
        expiresAt: new Date(Date.now() - 1_000).toISOString(),
        qrPayload: {
          relayUrl: `ws://127.0.0.1:${port}/ws`,
          deviceId: DEVICE_ID,
          code: "135790",
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 50));
    const res = await fetch(`${base}/pairing/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "135790", deviceName: "QA手机" }),
    });
    expect(res.status).toBe(410);
    const err = (await res.json()) as { error: { code: string } };
    expect(err.error.code).toBe("PAIRING_CODE_EXPIRED");

    // 非法格式 → 400
    const res2 = await fetch(`${base}/pairing/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "12a456", deviceName: "QA手机" }),
    });
    expect(res2.status).toBe(400);
    const err2 = (await res2.json()) as { error: { code: string } };
    expect(err2.error.code).toBe("VALIDATION");

    await desktop.close();
  });

  it("签发 → claim 换取 mobileToken → 手机 hello 鉴权成功并拿到设备名", async () => {
    const desktop = await openDesktop();
    const { mobileToken } = await pairPhone(desktop, "246813");
    expect(mobileToken).toMatch(/^[0-9a-f]{64}$/);

    const mobile = await openMobile(mobileToken);
    const ready = mobile.frames.find((f) => f.kind === "mobile.ready");
    expect((ready as { deviceName: string }).deviceName).toBe("QA电脑");
    expect((ready as { online: boolean }).online).toBe(true);
    await mobile.close();
    await desktop.close();

    // 清理绑定
    handle.store.unbindMobile(
      handle.store.mobileByToken(mobileToken)?.mobileId ?? "",
    );
  });
});

describe("REST 解绑（U3 自助撤销）", () => {
  it("解绑后令牌立即失效：mobile.hello 被拒", async () => {
    const desktop = await openDesktop();
    const { mobileToken } = await pairPhone(desktop, "135791");
    const mobile = await openMobile(mobileToken);
    await mobile.close();

    // REST 解绑
    const res = await fetch(`${base}/binding/unbind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mobileToken }),
    });
    expect(res.status).toBe(200);
    const ok = (await res.json()) as { ok: boolean };
    expect(ok.ok).toBe(true);

    // 令牌立即失效
    const again = await connect();
    again.send(makeRelayFrame({ kind: "mobile.hello", token: mobileToken }));
    const frame = await again.wait((f) => f.kind === "rpc.result");
    expect(
      (frame as { error?: { code: string } }).error?.code,
    ).toBe("UNAUTHORIZED");
    await again.close();

    // 无效令牌解绑 → 401
    const res2 = await fetch(`${base}/binding/unbind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mobileToken: "e".repeat(64) }),
    });
    expect(res2.status).toBe(401);

    await desktop.close();
  });
});

describe("presence 上线广播 / 多手机广播路由", () => {
  it("桌面端上线 → 已绑定手机收到 presence online:true；runtime 与 rpc.result 广播到全部绑定手机", async () => {
    // 先绑定两台手机（桌面端暂不连，避免错过上线 presence）
    const { mobileToken: token1 } = await pairPhoneOffline("246814");
    const { mobileToken: token2 } = await pairPhoneOffline("246815");
    const m1 = await openMobile(token1);
    const m2 = await openMobile(token2);

    // 桌面端上线 → 两台手机都收到 presence online:true
    const desktop = await openDesktop();
    const p1 = await m1.wait(
      (f) => f.kind === "presence" && (f as { online: boolean }).online === true,
    );
    expect((p1 as { deviceId: string }).deviceId).toBe(DEVICE_ID);
    const p2 = await m2.wait((f) => f.kind === "presence");
    expect((p2 as { online: boolean }).online).toBe(true);

    // runtime 帧广播到全部绑定手机
    desktop.send(
      makeRelayFrame({
        kind: "runtime",
        deviceId: DEVICE_ID,
        sessionId: "sess-qa",
        sseId: "7",
        event: {
          v: 1,
          type: "message.delta",
          threadId: "sess-qa",
          turnId: "t-qa",
          delta: "广播测试",
        },
      }),
    );
    const r1 = await m1.wait((f) => f.kind === "runtime" && (f as { sseId: string }).sseId === "7");
    expect((r1 as { sessionId: string }).sessionId).toBe("sess-qa");
    const r2 = await m2.wait((f) => f.kind === "runtime");
    expect((r2 as { sseId: string }).sseId).toBe("7");

    // 手机 A 发 rpc → 电脑端 → rpc.result 广播回全部手机（各按 id 消费）
    m1.send(
      makeRelayFrame({
        kind: "rpc",
        id: "qa-rpc-9",
        method: "bootstrap",
        params: {},
      }),
    );
    const atDesktop = await desktop.wait(
      (f) => f.kind === "rpc" && (f as { id: string }).id === "qa-rpc-9",
    );
    expect((atDesktop as { method: string }).method).toBe("bootstrap");
    desktop.send(
      makeRelayFrame({
        kind: "rpc.result",
        id: "qa-rpc-9",
        ok: true,
        result: { ok: true },
      }),
    );
    const res1 = await m1.wait(
      (f) => f.kind === "rpc.result" && (f as { id: string }).id === "qa-rpc-9",
    );
    expect((res1 as { ok: boolean }).ok).toBe(true);
    const res2 = await m2.wait(
      (f) => f.kind === "rpc.result" && (f as { id: string }).id === "qa-rpc-9",
    );
    expect((res2 as { ok: boolean }).ok).toBe(true);

    await desktop.close();
    await m1.close();
    await m2.close();

    handle.store.unbindMobile(
      handle.store.mobileByToken(token1)?.mobileId ?? "",
    );
    handle.store.unbindMobile(
      handle.store.mobileByToken(token2)?.mobileId ?? "",
    );
  });
});

describe("/health 统计", () => {
  it("报告 devices / online / mobiles 计数", async () => {
    const health = (await (await fetch(`${base}/health`)).json()) as {
      ok: boolean;
      devices: number;
      online: number;
      mobiles: number;
    };
    expect(health.ok).toBe(true);
    expect(health.devices).toBeGreaterThanOrEqual(1);
    expect(health.online).toBe(0); // 上一个用例后桌面端已断开
    expect(health.mobiles).toBe(0); // 全部已解绑
  });
});

/** 辅助：不经 WSS 直接登记配对码并 claim（桌面端不在线场景）。 */
async function pairPhoneOffline(code: string): Promise<{ mobileToken: string }> {
  handle.store.acceptPairingCode({
    code,
    deviceId: DEVICE_ID,
    expiresAt: Date.now() + 60_000,
    used: false,
  });
  const claimed = await claimPhone(code);
  return { mobileToken: claimed.mobileToken };
}
