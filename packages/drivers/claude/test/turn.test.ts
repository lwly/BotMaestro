import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { ClaudeCliDriver } from "../src/cli-driver.js";

async function fakeClaude(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-claude-driver-"));
  const bin = join(dir, "claude");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new ClaudeCliDriver({ bin });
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

describe("ClaudeCliDriver.startTurn", () => {
  it("stream-json 的 assistant 文本与 result 行映射为完整回合", async () => {
    const bin = await fakeClaude(
      '#!/bin/sh\n' +
        'echo \'{"type":"system","subtype":"init"}\'\n' +
        'echo \'{"type":"assistant","message":{"content":[{"type":"text","text":"你好"}]}}\'\n' +
        'echo \'{"type":"result","subtype":"success","is_error":false,"result":"你好"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.map((ev) => ev.type)).toEqual([
      "turn.started",
      "message.delta",
      "turn.completed",
    ]);
    expect(events[1]).toMatchObject({ type: "message.delta", delta: "你好" });
  });

  it("result 错误行映射为 turn.failed", async () => {
    const bin = await fakeClaude(
      '#!/bin/sh\n' +
        'echo \'{"type":"result","subtype":"error_during_execution","is_error":true,"result":"模型超时"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "CLAUDE_ERROR",
      messageZh: "模型超时",
    });
  });

  it("Please run /login 归类为 AUTH_REQUIRED 而非普通退出码", async () => {
    const bin = await fakeClaude('#!/bin/sh\necho "Invalid API key · Please run /login" >&2\nexit 1\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "AUTH_REQUIRED",
    });
  });

  it("进程异常退出且无 JSON 输出时报退出码", async () => {
    const bin = await fakeClaude('#!/bin/sh\necho "boom" >&2\nexit 3\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "EXIT_3" });
  });

  it("中断回合发出 INTERRUPTED", async () => {
    const bin = await fakeClaude('#!/bin/sh\nexec sleep 30\n');
    const driver = new ClaudeCliDriver({ bin });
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
