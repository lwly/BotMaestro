import { describe, expect, it } from "vitest";
import { CursorCliDriver } from "../src/cli-driver.js";

describe("CursorCliDriver.probe", () => {
  it("returns installed:false with Chinese detail when bin missing", async () => {
    const driver = new CursorCliDriver({ bin: "/nonexistent/cursor-agent-bin" });
    const result = await driver.probe();
    expect(result.engine).toBe("cursor");
    expect(result.installed).toBe(false);
    expect(result.version).toBeNull();
    expect(result.detail).toContain("未找到 Cursor Agent");
  });

  it("emits engine.unavailable when startTurn cannot spawn", async () => {
    const driver = new CursorCliDriver({ bin: "/nonexistent/cursor-agent-bin" });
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
    // spawn error is async on child; wait briefly
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toContain("turn.started");
    expect(events).toContain("engine.unavailable");
    expect(events).toContain("turn.failed");
  });
});
