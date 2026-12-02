import { describe, expect, it } from "vitest";
import {
  mobileMethodAllowed,
  mobileNotificationVisible,
  MOBILE_METHODS,
  MOBILE_NOTIFICATIONS,
  MOBILE_OPERATE_METHODS,
  MOBILE_VIEW_METHODS,
  parseRelayFrame,
} from "./relay.js";

describe("MOBILE_METHODS 白名单（TECH v0.7 §5）", () => {
  it("view 档允许读方法，拒绝写方法", () => {
    for (const method of MOBILE_VIEW_METHODS) {
      expect(mobileMethodAllowed(method, "view")).toBe(true);
    }
    for (const method of MOBILE_OPERATE_METHODS) {
      expect(mobileMethodAllowed(method, "view")).toBe(false);
    }
  });

  it("operate 档允许全部白名单方法", () => {
    for (const method of MOBILE_METHODS) {
      expect(mobileMethodAllowed(method, "operate")).toBe(true);
    }
  });

  it("不在白名单的方法任何档位都拒绝（新增端点默认不可见）", () => {
    expect(mobileMethodAllowed("usage_probe" as never, "operate")).toBe(false);
  });

  it("白名单恰好覆盖现有全部 8 个 RPC 方法", () => {
    expect([...MOBILE_METHODS].sort()).toEqual(
      ["bootstrap", "events.subscribe", "history", "interrupt", "resolve_approval", "send_message", "session.create", "unbind"].sort(),
    );
  });

  it("通知可见集包含 runtime/presence/配对回执/解绑，未知 kind 不可见", () => {
    expect(mobileNotificationVisible("runtime")).toBe(true);
    expect(mobileNotificationVisible("presence")).toBe(true);
    expect(mobileNotificationVisible("pairing.claimed")).toBe(true);
    expect(mobileNotificationVisible("mobile.unbound")).toBe(true);
    expect(mobileNotificationVisible("usage.updated")).toBe(false);
    expect([...MOBILE_NOTIFICATIONS].sort()).toEqual(["mobile.unbound", "pairing.claimed", "presence", "runtime"].sort());
  });

  it("MOBILE_DENIED 已入错误码枚举，rpc.result 可携带", () => {
    const frame = parseRelayFrame(
      JSON.stringify({
        v: 1,
        kind: "rpc.result",
        id: "r1",
        ok: false,
        error: { code: "MOBILE_DENIED", message: "当前设备权限档位不允许该操作" },
      }),
    );
    expect(frame).toMatchObject({ kind: "rpc.result", ok: false });
  });
});
