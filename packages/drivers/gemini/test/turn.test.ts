import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { GeminiCliDriver } from "../src/cli-driver.js";

async function fakeGemini(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-gemini-driver-"));
  const bin = join(dir, "gemini");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new GeminiCliDriver({ bin });
  const events: RuntimeEvent[] = [];
  await driver.startTurn(
    {
      threadId: "t",
      projectId: "p",
      botId: "b",
      system: "",
      userMessage: "hi",
      cwd: process.cwd(),
    },
    (ev) => events.push(ev),
  );
  await vi.waitFor(() => {
    expect(events.some((ev) => ev.type === "turn.completed" || ev.type === "turn.failed")).toBe(true);
  });
  return events;
}

describe("GeminiCliDriver.startTurn", () => {
  it("message 事件在 result 收尾后映射为完整回合", async () => {
    const bin = await fakeGemini(
      '#!/bin/sh\n' +
        'echo \'{"type":"init"}\'\n' +
        'echo \'{"type":"message","content":"好的"}\'\n' +
        'echo \'{"type":"result","status":"ok"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.map((ev) => ev.type)).toEqual([
      "turn.started",
      "message.delta",
      "turn.completed",
    ]);
    expect(events[1]).toMatchObject({ type: "message.delta", delta: "好的" });
  });

  it("error 事件映射为 turn.failed", async () => {
    const bin = await fakeGemini(
      '#!/bin/sh\n' +
        'echo \'{"type":"error","message":"quota exceeded"}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "GEMINI_ERROR",
      messageZh: "quota exceeded",
    });
  });

  it("result 错误状态映射为 turn.failed", async () => {
    const bin = await fakeGemini(
      '#!/bin/sh\n' +
        'echo \'{"type":"result","status":"error","error_message":"boom"}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "GEMINI_ERROR",
      messageZh: "boom",
    });
  });

  it("工具事件带摘要与 stepKey", async () => {
    const bin = await fakeGemini(
      '#!/bin/sh\n' +
        'echo \'{"type":"tool_use","tool_id":"c1","tool_name":"run_shell_command","args":{"command":"ls"}}\'\n' +
        'echo \'{"type":"message","content":"done"}\'\n' +
        'echo \'{"type":"result","status":"ok"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events[1]).toMatchObject({
      type: "tool.invoked",
      toolName: "run_shell_command",
      summary: "ls",
      input: "ls",
      stepKey: "gemini:c1",
    });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("未产出终态记录但正常退出时按完成处理", async () => {
    const bin = await fakeGemini(
      '#!/bin/sh\n' +
        'echo \'{"type":"init"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("无 JSON 输出的非零退出报退出码", async () => {
    const bin = await fakeGemini('#!/bin/sh\necho "boom" >&2\nexit 3\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "EXIT_3" });
  });

  it("中断回合发出 INTERRUPTED", async () => {
    const bin = await fakeGemini('#!/bin/sh\nexec sleep 30\n');
    const driver = new GeminiCliDriver({ bin });
    const events: RuntimeEvent[] = [];
    const handle = await driver.startTurn(
      {
        threadId: "t",
        projectId: "p",
        botId: "b",
        system: "",
        userMessage: "hi",
        cwd: process.cwd(),
      },
      (ev) => events.push(ev),
    );
    await handle.interrupt();
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "INTERRUPTED" });
  });
});
