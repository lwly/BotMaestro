import { describe, expect, it } from "vitest";
import { CopilotCliDriver, resolveAllowToolArgs } from "../src/cli-driver.js";

describe("resolveAllowToolArgs", () => {
  it("未设置时返回空数组", () => {
    expect(resolveAllowToolArgs(undefined)).toEqual([]);
    expect(resolveAllowToolArgs("")).toEqual([]);
  });

  it("all 映射为 --allow-all-tools", () => {
    expect(resolveAllowToolArgs("all")).toEqual(["--allow-all-tools"]);
  });

  it("逗号清单映射为逐个 --allow-tool", () => {
    expect(resolveAllowToolArgs("shell,read")).toEqual(["--allow-tool", "shell", "--allow-tool", "read"]);
  });
});

describe("CopilotCliDriver.probe", () => {
  it("bin 不存在时返回 installed:false 与中文说明", async () => {
    const driver = new CopilotCliDriver({ bin: "/nonexistent/copilot-bin" });
    const result = await driver.probe();
    expect(result.engine).toBe("copilot");
    expect(result.installed).toBe(false);
    expect(result.version).toBeNull();
    expect(result.detail).toContain("未找到 GitHub Copilot CLI");
  });

  it("startTurn spawn 失败时发出 engine.unavailable 与 turn.failed", async () => {
    const driver = new CopilotCliDriver({ bin: "/nonexistent/copilot-bin" });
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
