import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  makeRelayFrame,
  type RelayEnvelope,
} from "@botmaestro/protocol";
import WebSocket from "ws";
import { createRelayServer, type RelayServerHandle } from "../src/main.js";

let handle: RelayServerHandle;
let base: string;
let port: number;

const TOKEN_A = "a".repeat(64);
const DEVICE_ID = "dev-test-1";

interface Conn {
  ws: WebSocket;
  frames: RelayEnvelope[];
  wait(
    pred: (f: RelayEnvelope) => boolean,
    timeoutMs?: number,
  ): Promise<RelayEnvelope>;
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

async function openDesktop(): Promise<Conn> {
  const conn = await connect();
  conn.send(
    makeRelayFrame({
      kind: "desktop.hello",
      deviceId: DEVICE_ID,
      deviceToken: TOKEN_A,
      deviceName: "测试电脑",
    }),
  );
  const ready = await conn.wait((f) => f.kind === "desktop.ready");
  expect((ready as { ok: boolean }).ok).toBe(true);
  return conn;
}

async function openMobile(token: string): Promise<Conn> {
  const conn = await connect();
  conn.send(makeRelayFrame({ kind: "mobile.hello", token }));
  const ready = await conn.wait((f) => f.kind === "mobile.ready");
  expect((ready as { deviceId: string }).deviceId).toBe(DEVICE_ID);
  return conn;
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

describe("desktop.hello 自动注册", () => {
  it("首帧鉴权后回 desktop.ready，并出现在 /health online 列表", async () => {
    const desktop = await openDesktop();
    const health = (await (await fetch(`${base}/health`)).json()) as {
      ok: boolean;
      devices: number;
      online: number;
    };
    expect(health.ok).toBe(true);
    expect(health.devices).toBe(1);
    expect(health.online).toBe(1);
    await desktop.close();

    // 等 presence 清理
    await new Promise((r) => setTimeout(r, 100));
    const health2 = (await (await fetch(`${base}/health`)).json()) as {
      online: number;
    };
    expect(health2.online).toBe(0);
  });

  it("令牌不匹配回 UNAUTHORIZED 且不建立会话", async () => {
    const bad = await connect();
    bad.send(
      makeRelayFrame({
        kind: "desktop.hello",
        deviceId: DEVICE_ID,
        deviceToken: "b".repeat(64),
      }),
    );
    const ready = await bad.wait((f) => f.kind === "desktop.ready");
    expect((ready as { ok: boolean; error?: { code: string } }).ok).toBe(false);
    expect(
      (ready as { error?: { code: string } }).error?.code,
    ).toBe("UNAUTHORIZED");
    await bad.close();
  });
});

describe("配对 claim", () => {
  it("pairing.created → claim 200；重复 claim 410 PAIRING_CODE_USED；未知码 404；过期 410", async () => {
    const desktop = await openDesktop();

    // 桌面端生成配对码（经 WSS 上报云端）
    desktop.send(
      makeRelayFrame({
        kind: "pairing.created",
        code: "246810",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        qrPayload: {
          relayUrl: `ws://127.0.0.1:${port}/ws`,
          deviceId: DEVICE_ID,
          code: "246810",
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 50));

    const res = await fetch(`${base}/pairing/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "246810", deviceName: "测试手机" }),
    });
    expect(res.status).toBe(200);
    const claimed = (await res.json()) as {
      mobileToken: string;
      deviceId: string;
      deviceName: string;
    };
    expect(claimed.deviceId).toBe(DEVICE_ID);
    expect(claimed.deviceName).toBe("测试电脑");
    expect(claimed.mobileToken).toMatch(/^[0-9a-f]{64}$/);

    // 电脑端收到 pairing.claimed
    const notice = await desktop.wait((f) => f.kind === "pairing.claimed");
    expect((notice as { deviceName: string }).deviceName).toBe("测试手机");

    // 重复 claim → 410 PAIRING_CODE_USED
    const res2 = await fetch(`${base}/pairing/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "246810", deviceName: "第二台手机" }),
    });
    expect(res2.status).toBe(410);
    const err2 = (await res2.json()) as { error: { code: string } };
    expect(err2.error.code).toBe("PAIRING_CODE_USED");

    // 过期码 → 410 PAIRING_CODE_EXPIRED
    handle.store.acceptPairingCode({
      code: "111111",
      deviceId: DEVICE_ID,
      expiresAt: Date.now() - 1000,
      used: false,
    });
    const res3 = await fetch(`${base}/pairing/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "111111", deviceName: "测试手机" }),
    });
    expect(res3.status).toBe(410);
    const err3 = (await res3.json()) as { error: { code: string } };
    expect(err3.error.code).toBe("PAIRING_CODE_EXPIRED");

    // 未知码 → 404
    const res4 = await fetch(`${base}/pairing/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "999999", deviceName: "测试手机" }),
    });
    expect(res4.status).toBe(404);
    const err4 = (await res4.json()) as { error: { code: string } };
    expect(err4.error.code).toBe("NOT_FOUND");

    await desktop.close();
    // 清理绑定，避免影响后续用例
    const rec = handle.store.mobileByToken(claimed.mobileToken);
    if (rec) handle.store.unbindMobile(rec.mobileId);
  });
});

describe("rpc 路由 / DEVICE_OFFLINE / runtime 透传 / presence", () => {
  it("手机 hello 后 rpc 路由到绑定设备，rpc.result 回传手机", async () => {
    const desktop = await openDesktop();
    const claimed = await claimNewPhone(desktop);
    const mobile = await openMobile(claimed.mobileToken);

    mobile.send(
      makeRelayFrame({
        kind: "rpc",
        id: "rpc-1",
        method: "bootstrap",
        params: {},
      }),
    );
    const rpcAtDesktop = await desktop.wait(
      (f) => f.kind === "rpc" && (f as { id: string }).id === "rpc-1",
    );
    expect((rpcAtDesktop as { method: string }).method).toBe("bootstrap");

    desktop.send(
      makeRelayFrame({
        kind: "rpc.result",
        id: "rpc-1",
        ok: true,
        result: { device: { name: "测试电脑", version: "0.0.1" } },
      }),
    );
    const result = await mobile.wait((f) => f.kind === "rpc.result");
    expect((result as { ok: boolean }).ok).toBe(true);

    // runtime 帧透传到手机
    desktop.send(
      makeRelayFrame({
        kind: "runtime",
        deviceId: DEVICE_ID,
        sessionId: "sess-x",
        sseId: "1",
        event: {
          v: 1,
          type: "message.delta",
          threadId: "sess-x",
          turnId: "t1",
          delta: "你好",
        },
      }),
    );
    const runtime = await mobile.wait((f) => f.kind === "runtime");
    expect((runtime as { sseId: string }).sseId).toBe("1");

    // presence：desktop 断开 → 手机收到 online:false
    await desktop.close();
    const presence = await mobile.wait((f) => f.kind === "presence");
    expect((presence as { online: boolean }).online).toBe(false);

    // 离线后 rpc → DEVICE_OFFLINE
    mobile.send(
      makeRelayFrame({
        kind: "rpc",
        id: "rpc-2",
        method: "bootstrap",
        params: {},
      }),
    );
    const offline = await mobile.wait(
      (f) =>
        f.kind === "rpc.result" &&
        (f as { id: string }).id === "rpc-2" &&
        !(f as { ok: boolean }).ok,
    );
    expect(
      (offline as { error?: { code: string } }).error?.code,
    ).toBe("DEVICE_OFFLINE");

    handle.store.unbindMobile(
      handle.store.mobileByToken(claimed.mobileToken)?.mobileId ?? "",
    );
  });
});

/** 辅助：为 desktop 生成配对码并 claim 一台新手机。 */
async function claimNewPhone(desktop: Conn): Promise<{ mobileToken: string }> {
  const code = String(100000 + Math.floor(Math.random() * 900000));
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
  const res = await fetch(`${base}/pairing/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, deviceName: "测试手机" }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { mobileToken: string };
}
