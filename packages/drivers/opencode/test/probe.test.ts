import { describe, expect, it } from "vitest";
import { OpencodeCliDriver } from "../src/cli-driver.js";

describe("OpencodeCliDriver.probe", () => {
  it("bin 不存在时返回 installed:false 与中文说明", async () => {
    const driver = new OpencodeCliDriver({ bin: "/nonexistent/opencode-bin" });
    const result = await driver.probe();
    expect(result.engine).toBe("opencode");
    expect(result.installed).toBe(false);
    expect(result.version).toBeNull();
    expect(result.detail).toContain("未找到 OpenCode CLI");
  });

  it("startTurn spawn 失败时发出 engine.unavailable 与 turn.failed", async () => {
    const driver = new OpencodeCliDriver({ bin: "/nonexistent/opencode-bin" });
    const events: string[] = [];
    const handle = await driver.startTurn(
      {
        threadId: "t",
        projectId: "p",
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
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events).toContain("turn.started");
    expect(events).toContain("engine.unavailable");
    expect(events).toContain("turn.failed");
  });
});
