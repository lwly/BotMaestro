import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  makeRelayFrame,
  type RelayEnvelope,
} from "@botmaestro/protocol";
import WebSocket from "ws";
import { newPairingCode, PAIRING_TTL_MS } from "../src/pairing.js";
import { claimClientIp } from "../src/http.js";
import { createRelayServer, type RelayServerHandle } from "../src/main.js";
import { RelayStore } from "../src/store.js";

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
  handle.store.enroll(DEVICE_ID, TOKEN_A, "测试电脑");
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

describe("desktop.hello 预先登记", () => {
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

  it("没登记过的 deviceId 不能靠 hello 抢注", async () => {
    const stranger = await connect();
    stranger.send(
      makeRelayFrame({
        kind: "desktop.hello",
        deviceId: "dev-stranger",
        deviceToken: "c".repeat(64),
        deviceName: "抢注",
      }),
    );
    const ready = await stranger.wait((f) => f.kind === "desktop.ready");
    expect((ready as { ok: boolean }).ok).toBe(false);
    expect(handle.store.getDevice("dev-stranger")).toBeNull();
    await stranger.close();
  });

  it("令牌不匹配回 UNAUTHORIZED 且不建立会话", async () => {
    handle.store.enroll(DEVICE_ID, TOKEN_A, "测试电脑");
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

describe("配对码", () => {
  it("用 CSPRNG 生成 6 位数字，且不会覆盖其他设备未过期的码", () => {
    const codes = new Set(Array.from({ length: 20 }, () => newPairingCode()));
    expect(codes.size).toBeGreaterThan(1);
    for (const code of codes) expect(code).toMatch(/^\d{6}$/);

    const store = new RelayStore();
    store.enroll("dev-a", "a".repeat(64));
    store.enroll("dev-b", "b".repeat(64));
    expect(
      store.acceptPairingCode({
        code: "424242",
        deviceId: "dev-a",
        expiresAt: Date.now() + 60_000,
        used: false,
      }),
    ).toBe(true);
    expect(
      store.acceptPairingCode({
        code: "424242",
        deviceId: "dev-b",
        expiresAt: Date.now() + 60_000,
        used: false,
      }),
    ).toBe(false);
    expect(store.claimCode("424242", "手机").deviceId).toBe("dev-a");
  });

  it("relay 将上报的配对码过期时间截断到服务端 TTL", async () => {
    const desktop = await openDesktop();
    const before = Date.now();
    desktop.send(
      makeRelayFrame({
        kind: "pairing.created",
        code: "777777",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        qrPayload: {
          relayUrl: `ws://127.0.0.1:${port}/ws`,
          deviceId: DEVICE_ID,
          code: "777777",
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 50));
    const pairingCodes = (handle.store as unknown as {
      pairingCodes: Map<string, { expiresAt: number }>;
    }).pairingCodes;
    const record = pairingCodes.get("777777");
    expect(record).toBeDefined();
    expect(record!.expiresAt).toBeLessThanOrEqual(before + PAIRING_TTL_MS + 100);
    pairingCodes.delete("777777");
    await desktop.close();
  });

  it("已用配对码保留重复 claim 语义后会清理", () => {
    const store = new RelayStore();
    store.enroll("dev-a", "a".repeat(64));
    const now = Date.now();
    store.acceptPairingCode({
      code: "424242",
      deviceId: "dev-a",
      expiresAt: now + 5 * 60_000,
      used: false,
    });
    store.claimCode("424242", "手机", now);
    expect(() => store.claimCode("424242", "手机", now + 1_000)).toThrow(/已被使用/);

    expect(() => store.claimCode("000000", "手机", now + 61_000)).toThrow(/不存在/);
    const pairingCodes = (store as unknown as { pairingCodes: Map<string, unknown> }).pairingCodes;
    expect(pairingCodes.has("424242")).toBe(false);
  });

  it("claim 限流表按键数封顶并清理过期 IP", () => {
    // 注放大全局限额：本用例验证的是按 IP 键数封顶与过期清理语义
    const store = new RelayStore({ global: 100_000 });
    const now = Date.now();
    for (let i = 0; i < 1100; i += 1) {
      expect(store.allowClaim(`198.51.100.${i % 255}:${i}`, now)).toBe(true);
    }
    const claimsByIp = (store as unknown as { claimsByIp: Map<string, number[]> }).claimsByIp;
    expect(claimsByIp.size).toBeLessThanOrEqual(1024);

    expect(store.allowClaim("203.0.113.9", now + 6 * 60 * 1000)).toBe(true);
    expect(claimsByIp.size).toBe(1);
    expect(claimsByIp.has("203.0.113.9")).toBe(true);
  });

  it("claim 全局限额：换 IP 也绕不过全局窗口", () => {
    const store = new RelayStore({ global: 10 });
    const now = Date.now();
    for (let i = 0; i < 10; i += 1) {
      expect(store.allowClaim(`192.0.2.${i}`, now)).toBe(true);
    }
    // 第 11 次换全新 IP 仍被全局窗口拦下
    expect(store.allowClaim("203.0.113.99", now)).toBe(false);
    // 窗口过后恢复
    expect(store.allowClaim("203.0.113.99", now + 6 * 60 * 1000)).toBe(true);
  });

  it("claim 超过限额返回 429", async () => {
    const isolated = createRelayServer();
    await new Promise<void>((resolve) => {
      isolated.server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = isolated.server.address();
    const isolatedPort = addr && typeof addr === "object" ? addr.port : 0;
    try {
      let limited = false;
      for (let i = 0; i < 40; i += 1) {
        const res = await fetch(`http://127.0.0.1:${isolatedPort}/pairing/claim`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: "000000", deviceName: "穷举" }),
        });
        if (res.status === 429) {
          limited = true;
          break;
        }
      }
      expect(limited).toBe(true);
    } finally {
      await isolated.close();
    }
  });

  it("本机反代才采用 X-Forwarded-For，直连不信这个头", () => {
    const forwarded = claimClientIp({
      socket: { remoteAddress: "127.0.0.1" },
      headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" },
    } as never);
    expect(forwarded).toBe("203.0.113.5");
    const direct = claimClientIp({
      socket: { remoteAddress: "198.51.100.9" },
      headers: { "x-forwarded-for": "203.0.113.5" },
    } as never);
    expect(direct).toBe("198.51.100.9");
  });

  it("旧版明文 token 记录加载时迁移为哈希并重写落盘", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-relay-legacy-"));
    const path = join(dir, "devices.json");
    const deviceToken = "f".repeat(64);
    const mobileToken = "a".repeat(64);
    // 手写一份旧版明文格式
    await writeFile(path, `${JSON.stringify({
      devices: [{
        deviceId: "dev-legacy",
        deviceToken,
        deviceName: "旧设备",
        online: false,
        lastSeenAt: new Date().toISOString(),
      }],
      mobiles: [{
        mobileId: "mob-legacy",
        deviceName: "旧手机",
        mobileToken,
        boundDeviceId: "dev-legacy",
        createdAt: new Date().toISOString(),
      }],
    })}\n`, "utf8");

    const store = await RelayStore.open(path);
    // 明文 token 仍可鉴权（迁移透明），但磁盘上已不再存明文
    expect(store.authDesktop("dev-legacy", deviceToken)).toBe(true);
    expect(store.mobileByToken(mobileToken)?.mobileId).toBe("mob-legacy");
    const raw = await readFile(path, "utf8");
    expect(raw).not.toContain(deviceToken);
    expect(raw).not.toContain(mobileToken);
    expect(raw).toContain("deviceTokenHash");
  });

  it("重启后仍拒绝用新令牌抢注已知 deviceId", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-relay-"));
    const path = join(dir, "devices.json");
    const first = await RelayStore.open(path);
    expect(first.enroll("dev-kept", "d".repeat(64), "原设备")).toBe(true);
    const second = await RelayStore.open(path);
    expect(second.authDesktop("dev-kept", "d".repeat(64))).toBe(true);
    expect(second.authDesktop("dev-kept", "e".repeat(64))).toBe(false);
    expect(second.enroll("dev-kept", "e".repeat(64))).toBe(false);
  });

  it("手机绑定随设备一起落盘，relay 重启后 token 仍可用；解绑也落盘", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-relay-mobile-"));
    const path = join(dir, "devices.json");
    const first = await RelayStore.open(path);
    first.enroll("dev-kept", "d".repeat(64), "原设备");
    first.acceptPairingCode({
      code: "424242",
      deviceId: "dev-kept",
      expiresAt: Date.now() + 60_000,
      used: false,
    });
    const claimed = first.claimCode("424242", "手机");

    const second = await RelayStore.open(path);
    const restored = second.mobileByToken(claimed.mobileToken);
    expect(restored?.mobileId).toBe(claimed.mobileId);
    expect(restored?.boundDeviceId).toBe("dev-kept");

    expect(second.unbindMobile(claimed.mobileId)).toBe(true);
    const third = await RelayStore.open(path);
    expect(third.mobileByToken(claimed.mobileToken)).toBeNull();
  });
});
