import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { OpencodeCliDriver } from "../src/cli-driver.js";

async function fakeOpencode(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-opencode-driver-"));
  const bin = join(dir, "opencode");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new OpencodeCliDriver({ bin });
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

describe("OpencodeCliDriver.startTurn", () => {
  it("text 事件在正常退出后映射为完整回合", async () => {
    const bin = await fakeOpencode(
      '#!/bin/sh\n' +
        'echo \'{"type":"step_start","part":{"type":"step-start"}}\'\n' +
        'echo \'{"type":"text","part":{"type":"text","text":"好的","time":{"end":1}}}\'\n' +
        'echo \'{"type":"step_finish","part":{"type":"step-finish"}}\'\n',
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
    const bin = await fakeOpencode(
      '#!/bin/sh\n' +
        'echo \'{"type":"error","error":{"name":"APIError","data":{"message":"Upstream request failed"}}}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "OPENCODE_ERROR",
      messageZh: "Upstream request failed",
    });
  });

  it("工具事件带输出与失败标记", async () => {
    const bin = await fakeOpencode(
      '#!/bin/sh\n' +
        'echo \'{"type":"tool_use","part":{"id":"p1","type":"tool","tool":"bash","state":{"status":"completed","input":{"command":"ls"},"output":"a"}}}\'\n' +
        'echo \'{"type":"text","part":{"type":"text","text":"done","time":{"end":1}}}\'\n',
    );
    const events = await runTurn(bin);
    expect(events[1]).toMatchObject({
      type: "tool.invoked",
      toolName: "bash",
      summary: "ls",
      output: "a",
      stepKey: "opencode:p1",
    });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("未登录归类为 AUTH_REQUIRED", async () => {
    const bin = await fakeOpencode('#!/bin/sh\necho "authentication required" >&2\nexit 1\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "AUTH_REQUIRED" });
  });

  it("无 JSON 输出的非零退出报退出码", async () => {
    const bin = await fakeOpencode('#!/bin/sh\necho "boom" >&2\nexit 3\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "EXIT_3" });
  });

  it("中断回合发出 INTERRUPTED", async () => {
    const bin = await fakeOpencode('#!/bin/sh\nexec sleep 30\n');
    const driver = new OpencodeCliDriver({ bin });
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
