import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { CopilotCliDriver } from "../src/cli-driver.js";

async function fakeCopilot(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-copilot-driver-"));
  const bin = join(dir, "copilot");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new CopilotCliDriver({ bin });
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

describe("CopilotCliDriver.startTurn", () => {
  it("message_delta 事件在正常退出后映射为完整回合", async () => {
    const bin = await fakeCopilot(
      '#!/bin/sh\n' +
        'echo \'{"type":"assistant.message_delta","data":{"content":"好的"}}\'\n' +
        'echo \'{"type":"result","data":{"sessionId":"s","exitCode":0}}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.map((ev) => ev.type)).toEqual([
      "turn.started",
      "message.delta",
      "turn.completed",
    ]);
    expect(events[1]).toMatchObject({ type: "message.delta", delta: "好的" });
  });

  it("session.error 事件映射为 turn.failed", async () => {
    const bin = await fakeCopilot(
      '#!/bin/sh\n' +
        'echo \'{"type":"session.error","data":{"message":"rate limited"}}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "COPILOT_ERROR",
      messageZh: "rate limited",
    });
  });

  it("工具事件带摘要与 stepKey", async () => {
    const bin = await fakeCopilot(
      '#!/bin/sh\n' +
        'echo \'{"type":"tool.execution_start","data":{"toolCallId":"c1","toolName":"shell","input":{"command":"ls"}}}\'\n' +
        'echo \'{"type":"assistant.message_delta","data":{"content":"done"}}\'\n',
    );
    const events = await runTurn(bin);
    expect(events[1]).toMatchObject({
      type: "tool.invoked",
      toolName: "shell",
      summary: "ls",
      input: "ls",
      stepKey: "copilot:c1",
    });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("无 JSON 输出的非零退出报退出码", async () => {
    const bin = await fakeCopilot('#!/bin/sh\necho "boom" >&2\nexit 3\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "EXIT_3" });
  });

  it("中断回合发出 INTERRUPTED", async () => {
    const bin = await fakeCopilot('#!/bin/sh\nexec sleep 30\n');
    const driver = new CopilotCliDriver({ bin });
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
