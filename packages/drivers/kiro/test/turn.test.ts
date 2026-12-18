import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { KiroCliDriver } from "../src/cli-driver.js";

async function fakeKiro(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-kiro-driver-"));
  const bin = join(dir, "kiro-cli");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new KiroCliDriver({ bin });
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

describe("KiroCliDriver.startTurn", () => {
  it("sessionUpdate 文本事件在正常退出后映射为完整回合", async () => {
    const bin = await fakeKiro(
      '#!/bin/sh\n' +
        'echo \'{"type":"runStarted","data":{"sessionId":"s"}}\'\n' +
        'echo \'{"type":"sessionUpdate","data":{"sessionId":"s","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"好的"}}}}\'\n' +
        'echo \'{"type":"runFinished","data":{"sessionId":"s","finalText":"好的"}}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.map((ev) => ev.type)).toEqual([
      "turn.started",
      "message.delta",
      "turn.completed",
    ]);
    expect(events[1]).toMatchObject({ type: "message.delta", delta: "好的" });
  });

  it("runError 事件映射为 turn.failed", async () => {
    const bin = await fakeKiro(
      '#!/bin/sh\n' +
        'echo \'{"type":"runError","data":{"sessionId":null,"stage":"model","message":"ThrottlingException"}}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "KIRO_ERROR",
      messageZh: "ThrottlingException",
    });
  });

  it("runError stage=auth 归类为 AUTH_REQUIRED", async () => {
    const bin = await fakeKiro(
      '#!/bin/sh\n' +
        'echo \'{"type":"runError","data":{"sessionId":null,"stage":"auth","message":"Not logged in."}}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "AUTH_REQUIRED" });
  });

  it("未产出终态记录但正常退出时按完成处理", async () => {
    const bin = await fakeKiro(
      '#!/bin/sh\n' +
        'echo \'{"type":"runStarted","data":{"sessionId":"s"}}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("工具事件带摘要与 stepKey", async () => {
    const bin = await fakeKiro(
      '#!/bin/sh\n' +
        'echo \'{"type":"sessionUpdate","data":{"update":{"sessionUpdate":"tool_call","toolCallId":"c1","title":"execute_bash","rawInput":{"command":"ls"}}}}\'\n' +
        'echo \'{"type":"sessionUpdate","data":{"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"done"}}}}\'\n',
    );
    const events = await runTurn(bin);
    expect(events[1]).toMatchObject({
      type: "tool.invoked",
      toolName: "execute_bash",
      summary: "ls",
      input: "ls",
      stepKey: "kiro:c1",
    });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("无 JSON 输出的非零退出报退出码", async () => {
    const bin = await fakeKiro('#!/bin/sh\necho "boom" >&2\nexit 3\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "EXIT_3" });
  });

  it("中断回合发出 INTERRUPTED", async () => {
    const bin = await fakeKiro('#!/bin/sh\nexec sleep 30\n');
    const driver = new KiroCliDriver({ bin });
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
