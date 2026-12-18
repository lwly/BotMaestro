import { describe, expect, it } from "vitest";
import { GrokCliDriver, resolveAllowArgs } from "../src/cli-driver.js";

describe("resolveAllowArgs", () => {
  it("未设置时返回空数组", () => {
    expect(resolveAllowArgs(undefined)).toEqual([]);
    expect(resolveAllowArgs("")).toEqual([]);
  });

  it("all / yolo 映射为 --always-approve", () => {
    expect(resolveAllowArgs("all")).toEqual(["--always-approve"]);
    expect(resolveAllowArgs("yolo")).toEqual(["--always-approve"]);
  });

  it("逗号规则清单映射为逐个 --allow=", () => {
    expect(resolveAllowArgs("read,edit")).toEqual(["--allow=read", "--allow=edit"]);
  });
});

describe("GrokCliDriver.probe", () => {
  it("bin 不存在时返回 installed:false 与中文说明", async () => {
    const driver = new GrokCliDriver({ bin: "/nonexistent/grok-bin" });
    const result = await driver.probe();
    expect(result.engine).toBe("grok");
    expect(result.installed).toBe(false);
    expect(result.version).toBeNull();
    expect(result.detail).toContain("未找到 Grok CLI");
  });

  it("listModels 在 bin 不存在时返回 supported:false", async () => {
    const driver = new GrokCliDriver({ bin: "/nonexistent/grok-bin" });
    const result = await driver.listModels();
    expect(result.engine).toBe("grok");
    expect(result.supported).toBe(false);
    expect(result.models).toBeNull();
  });

  it("startTurn spawn 失败时发出 engine.unavailable 与 turn.failed", async () => {
    const driver = new GrokCliDriver({ bin: "/nonexistent/grok-bin" });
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
