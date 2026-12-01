import { describe, expect, it } from "vitest";
import {
  BootstrapResultSchema,
  DesktopHelloFrameSchema,
  EventsSubscribeParamsSchema,
  HistoryLineSchema,
  HistoryParamsSchema,
  MobileHelloFrameSchema,
  PairingCreatedFrameSchema,
  PairingClaimedFrameSchema,
  PresenceFrameSchema,
  QrPayloadSchema,
  RelayEnvelopeSchema,
  ResolveApprovalParamsSchema,
  RpcFrameSchema,
  RpcResultFrameSchema,
  RuntimeForwardFrameSchema,
  SendMessageParamsSchema,
  parseRelayFrame,
} from "./relay.js";

const TOKEN = "a".repeat(64);
const DELTA = {
  v: 1,
  type: "message.delta",
  threadId: "sess-abc",
  turnId: "t1",
  delta: "你好",
} as const;

describe("desktop.hello", () => {
  it("accepts valid hello", () => {
    const frame = DesktopHelloFrameSchema.parse({
      v: 1,
      kind: "desktop.hello",
      deviceId: "dev-1",
      deviceToken: TOKEN,
    });
    expect(frame.kind).toBe("desktop.hello");
  });

  it("rejects malformed token", () => {
    expect(() =>
      DesktopHelloFrameSchema.parse({
        v: 1,
        kind: "desktop.hello",
        deviceId: "dev-1",
        deviceToken: "short",
      }),
    ).toThrow();
  });
});

describe("mobile.hello / mobile.ready", () => {
  it("accepts mobile hello", () => {
    expect(
      MobileHelloFrameSchema.parse({ v: 1, kind: "mobile.hello", token: TOKEN })
        .kind,
    ).toBe("mobile.hello");
  });

  it("rejects non-hex token", () => {
    expect(() =>
      MobileHelloFrameSchema.parse({ v: 1, kind: "mobile.hello", token: "xyz" }),
    ).toThrow();
  });
});

describe("rpc / rpc.result", () => {
  it("accepts rpc frame", () => {
    const frame = RpcFrameSchema.parse({
      v: 1,
      kind: "rpc",
      id: "r1",
      method: "send_message",
      params: { sessionId: "s1", text: "hi" },
    });
    expect(frame.method).toBe("send_message");
  });

  it("rejects unknown method", () => {
    expect(() =>
      RpcFrameSchema.parse({
        v: 1,
        kind: "rpc",
        id: "r1",
        method: "hack",
        params: {},
      }),
    ).toThrow();
  });

  it("rpc.result ok / error both valid", () => {
    expect(
      RpcResultFrameSchema.parse({ v: 1, kind: "rpc.result", id: "r1", ok: true })
        .ok,
    ).toBe(true);
    expect(
      RpcResultFrameSchema.parse({
        v: 1,
        kind: "rpc.result",
        id: "r1",
        ok: false,
        error: { code: "BUSY", message: "生成中" },
      }).error?.code,
    ).toBe("BUSY");
  });

  it("rejects invalid error code", () => {
    expect(() =>
      RpcResultFrameSchema.parse({
        v: 1,
        kind: "rpc.result",
        id: "r1",
        ok: false,
        error: { code: "WHATEVER", message: "?" },
      }),
    ).toThrow();
  });
});

describe("rpc params", () => {
  it("history params default limit 50", () => {
    const p = HistoryParamsSchema.parse({ sessionId: "s1" });
    expect(p.limit).toBe(50);
  });

  it("rejects resolve_approval allow_dir", () => {
    expect(() =>
      ResolveApprovalParamsSchema.parse({
        approvalId: "a1",
        decision: "allow_dir",
      }),
    ).toThrow();
  });

  it("send_message rejects empty text", () => {
    expect(() =>
      SendMessageParamsSchema.parse({ sessionId: "s1", text: "" }),
    ).toThrow();
  });

  it("events.subscribe defaults since to empty map", () => {
    expect(EventsSubscribeParamsSchema.parse({}).since).toEqual({});
  });
});

describe("history lines", () => {
  it("accepts runtime line with real event", () => {
    const line = HistoryLineSchema.parse({
      kind: "runtime",
      sseId: "3",
      event: DELTA,
    });
    expect(line.kind).toBe("runtime");
  });

  it("accepts message line", () => {
    expect(
      HistoryLineSchema.parse({
        kind: "message",
        role: "user",
        text: "hi",
        ts: new Date().toISOString(),
      }).kind,
    ).toBe("message");
  });
});

describe("runtime forward / presence", () => {
  it("runtime frame carries original event", () => {
    const frame = RuntimeForwardFrameSchema.parse({
      v: 1,
      kind: "runtime",
      deviceId: "dev-1",
      sessionId: "sess-abc",
      sseId: "12",
      event: DELTA,
    });
    expect("type" in frame.event && frame.event.type).toBe("message.delta");
  });

  it("presence frame validates", () => {
    expect(
      PresenceFrameSchema.parse({
        v: 1,
        kind: "presence",
        deviceId: "dev-1",
        deviceName: "我的电脑",
        online: true,
      }).online,
    ).toBe(true);
  });
});

describe("pairing frames", () => {
  it("pairing.created validates code + qrPayload", () => {
    const frame = PairingCreatedFrameSchema.parse({
      v: 1,
      kind: "pairing.created",
      code: "123456",
      expiresAt: new Date().toISOString(),
      qrPayload: { relayUrl: "ws://x/ws", deviceId: "dev-1", code: "123456" },
    });
    expect(frame.qrPayload.code).toBe("123456");
  });

  it("rejects 5-digit pairing code", () => {
    expect(() =>
      QrPayloadSchema.parse({
        relayUrl: "ws://x/ws",
        deviceId: "dev-1",
        code: "12345",
      }),
    ).toThrow();
  });

  it("pairing.claimed validates", () => {
    expect(
      PairingClaimedFrameSchema.parse({
        v: 1,
        kind: "pairing.claimed",
        mobileId: "m1",
        deviceName: "iPhone",
      }).mobileId,
    ).toBe("m1");
  });
});

describe("bootstrap result", () => {
  it("accepts minimal payload", () => {
    const r = BootstrapResultSchema.parse({
      device: { name: "我的电脑", version: "0.0.1" },
      projects: [{ id: "p1", name: "工作" }],
      sessions: [
        {
          session: {
            id: "s1",
            projectId: "p1",
            targetType: "bot",
            targetId: "b1",
            name: "工程助手",
            createdAt: new Date().toISOString(),
          },
          target: { id: "b1", name: "工程助手", engine: "codex" },
          preview: null,
          unread: 0,
          approvalPending: false,
        },
      ],
    });
    expect(r.sessions).toHaveLength(1);
  });
});

describe("RelayEnvelopeSchema / parseRelayFrame", () => {
  it("parses a full envelope from JSON text", () => {
    const raw = JSON.stringify({
      v: 1,
      kind: "presence",
      deviceId: "dev-1",
      deviceName: "我的电脑",
      online: false,
    });
    const frame = parseRelayFrame(raw);
    expect(frame?.kind).toBe("presence");
  });

  it("returns null for garbage", () => {
    expect(parseRelayFrame("not json")).toBeNull();
    expect(parseRelayFrame(JSON.stringify({ v: 1, kind: "bogus" }))).toBeNull();
  });

  it("discriminated union rejects missing v", () => {
    expect(() =>
      RelayEnvelopeSchema.parse({ kind: "presence", deviceId: "d" }),
    ).toThrow();
  });
});
