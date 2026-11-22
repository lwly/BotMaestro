import { describe, expect, it } from "vitest";
import { RuntimeEventSchema } from "./events.js";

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