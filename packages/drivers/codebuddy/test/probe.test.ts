import { describe, expect, it } from "vitest";
import { CodeBuddyCliDriver } from "../src/cli-driver.js";

describe("CodeBuddyCliDriver.probe", () => {
  it("returns installed:false with Chinese detail when bin missing", async () => {
    const driver = new CodeBuddyCliDriver({
      bin: "/nonexistent/codebuddy-bin",
    });
    const result = await driver.probe();
    expect(result.engine).toBe("codebuddy");
    expect(result.installed).toBe(false);
    expect(result.version).toBeNull();
    expect(result.detail).toContain("未找到 CodeBuddy");
  });

  it("emits engine.unavailable when startTurn cannot spawn", async () => {
    const driver = new CodeBuddyCliDriver({
      bin: "/nonexistent/codebuddy-bin",
    });
    const events: string[] = [];
    const handle = await driver.startTurn(
      {
        threadId: "t",
        channelId: "c",
        botId: "b",
        system: "",
        userMessage: "hi",
        cwd: process.cwd(),
      },
      (ev) => {
        events.push(ev.type);
      },
    );
    expect(handle.turnId).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toContain("turn.started");
    expect(events).toContain("engine.unavailable");
    expect(events).toContain("turn.failed");
  });
});
