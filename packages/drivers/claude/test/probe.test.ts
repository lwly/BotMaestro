import { describe, expect, it } from "vitest";
import { ClaudeCliDriver, resolveClaudeBin } from "../src/cli-driver.js";

describe("ClaudeCliDriver.probe", () => {
  it("bin 不存在时返回 installed:false 与中文说明", async () => {
    const driver = new ClaudeCliDriver({ bin: "/nonexistent/claude-bin" });
    const result = await driver.probe();
    expect(result.engine).toBe("claude");
    expect(result.installed).toBe(false);
    expect(result.version).toBeNull();
    expect(result.detail).toContain("未找到 Claude Code CLI");
  });

  it("startTurn spawn 失败时发出 engine.unavailable 与 turn.failed", async () => {
    const driver = new ClaudeCliDriver({ bin: "/nonexistent/claude-bin" });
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

describe("resolveClaudeBin", () => {
  it("优先使用 BOTMAESTRO_CLAUDE_BIN", () => {
    expect(resolveClaudeBin({ BOTMAESTRO_CLAUDE_BIN: "/tmp/custom-claude" }, "darwin")).toBe(
      "/tmp/custom-claude",
    );
  });

  it("macOS 无 PATH 命中时回落 ~/.local/bin/claude", () => {
    const home = "/Users/tester";
    const resolved = resolveClaudeBin({ HOME: home }, "darwin");
    expect(resolved === "claude" || resolved === `${home}/.local/bin/claude`).toBe(true);
  });
});
