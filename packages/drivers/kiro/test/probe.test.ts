import { describe, expect, it } from "vitest";
import { KiroCliDriver, resolveTrustArgs } from "../src/cli-driver.js";

describe("resolveTrustArgs", () => {
  it("未设置时返回空数组", () => {
    expect(resolveTrustArgs(undefined)).toEqual([]);
    expect(resolveTrustArgs("")).toEqual([]);
  });

  it("all 映射为 --trust-all-tools", () => {
    expect(resolveTrustArgs("all")).toEqual(["--trust-all-tools"]);
  });

  it("逗号清单映射为 --trust-tools=...", () => {
    expect(resolveTrustArgs("read,grep")).toEqual(["--trust-tools=read,grep"]);
  });
});

describe("KiroCliDriver.probe", () => {
  it("bin 不存在时返回 installed:false 与中文说明", async () => {
    const driver = new KiroCliDriver({ bin: "/nonexistent/kiro-bin" });
    const result = await driver.probe();
    expect(result.engine).toBe("kiro");
    expect(result.installed).toBe(false);
    expect(result.version).toBeNull();
    expect(result.detail).toContain("未找到 Kiro CLI");
  });

  it("listModels 在 bin 不存在时返回 supported:false", async () => {
    const driver = new KiroCliDriver({ bin: "/nonexistent/kiro-bin" });
    const result = await driver.listModels();
    expect(result.engine).toBe("kiro");
    expect(result.supported).toBe(false);
    expect(result.models).toBeNull();
  });

  it("startTurn spawn 失败时发出 engine.unavailable 与 turn.failed", async () => {
    const driver = new KiroCliDriver({ bin: "/nonexistent/kiro-bin" });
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
