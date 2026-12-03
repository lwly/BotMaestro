import { describe, expect, it } from "vitest";
import { RuntimeEventSchema, dedupKeyOf } from "./events.js";

describe("RuntimeEventSchema", () => {
  it("parses message.delta", () => {
    const ev = RuntimeEventSchema.parse({
      v: 1,
      type: "message.delta",
      threadId: "work:eng",
      turnId: "t1",
      delta: "你好",
    });
    expect(ev.type).toBe("message.delta");
  });

  it("rejects unknown type", () => {
    expect(() =>
      RuntimeEventSchema.parse({
        v: 1,
        type: "bogus",
        threadId: "a",
        turnId: "b",
      }),
    ).toThrow();
  });
});

describe("dedupKey", () => {
  it("accepts optional dedupKey on runtime events", () => {
    const ev = RuntimeEventSchema.parse({
      v: 1,
      type: "message.delta",
      threadId: "work:eng",
      turnId: "t1",
      delta: "你好",
      dedupKey: "work:eng:t1:message.delta:7",
    });
    expect(ev.type).toBe("message.delta");
    expect(ev.dedupKey).toBe("work:eng:t1:message.delta:7");
  });

  it("parses old transcripts without dedupKey", () => {
    const ev = RuntimeEventSchema.parse({
      v: 1,
      type: "turn.started",
      threadId: "s1",
      turnId: "t1",
      botId: "b1",
    });
    expect(ev.dedupKey).toBeUndefined();
  });
});

describe("dedupKeyOf", () => {
  it("composes a stable threadId:turnId:type:seq key", () => {
    expect(dedupKeyOf("s1", "t2", "approval.required", 42)).toBe(
      "s1:t2:approval.required:42",
    );
    // 数字与等值字符串 seq 产出同一键
    expect(dedupKeyOf("s1", "t2", "approval.required", "42")).toBe(
      "s1:t2:approval.required:42",
    );
    // 同一事件多次调用结果一致
    expect(dedupKeyOf("s1", "t2", "approval.required", 42)).toBe(
      dedupKeyOf("s1", "t2", "approval.required", 42),
    );
  });

  it("returns undefined when any component is missing", () => {
    expect(dedupKeyOf("", "t1", "turn.started", 1)).toBeUndefined();
    expect(dedupKeyOf("s1", "", "turn.started", 1)).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "", 1)).toBeUndefined();
  });

  it("returns undefined for non-positive or non-numeric seq", () => {
    expect(dedupKeyOf("s1", "t1", "turn.started", 0)).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "turn.started", -3)).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "turn.started", "abc")).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "turn.started", Number.NaN)).toBeUndefined();
  });
});