import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { QoderCnCliDriver } from "../src/cli-driver.js";

async function fakeQoderCn(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-qodercn-driver-"));
  const bin = join(dir, "qodercn");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new QoderCnCliDriver({ bin });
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

describe("QoderCnCliDriver.startTurn", () => {
  it("assistant 文本块在正常退出后映射为完整回合", async () => {
    const bin = await fakeQoderCn(
      '#!/bin/sh\n' +
        'echo \'{"type":"system","subtype":"init"}\'\n' +
        'echo \'{"type":"assistant","message":{"content":[{"type":"text","text":"好的"}]}}\'\n' +
        'echo \'{"type":"result","subtype":"success","result":"好的"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.map((ev) => ev.type)).toEqual([
      "turn.started",
      "message.delta",
      "turn.completed",
    ]);
    expect(events[1]).toMatchObject({ type: "message.delta", delta: "好的" });
  });

  it("result 失败行映射为 turn.failed", async () => {
    const bin = await fakeQoderCn(
      '#!/bin/sh\n' +
        'echo \'{"type":"result","subtype":"error_during_execution","is_error":true,"error":"boom"}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "QODERCN_ERROR",
      messageZh: "boom",
    });
  });

  it("工具事件带摘要与 stepKey", async () => {
    const bin = await fakeQoderCn(
      '#!/bin/sh\n' +
        'echo \'{"type":"assistant","message":{"content":[{"type":"tool_use","id":"c1","name":"bash","input":{"command":"ls"}}]}}\'\n' +
        'echo \'{"type":"assistant","message":{"content":[{"type":"text","text":"done"}]}}\'\n',
    );
    const events = await runTurn(bin);
    expect(events[1]).toMatchObject({
      type: "tool.invoked",
      toolName: "bash",
      summary: "ls",
      input: "ls",
      stepKey: "qodercn:c1",
    });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("未产出终态记录但正常退出时按完成处理", async () => {
    const bin = await fakeQoderCn(
      '#!/bin/sh\n' +
        'echo \'{"type":"system","subtype":"init"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("无 JSON 输出的非零退出报退出码", async () => {
    const bin = await fakeQoderCn('#!/bin/sh\necho "boom" >&2\nexit 3\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "EXIT_3" });
  });

  it("中断回合发出 INTERRUPTED", async () => {
    const bin = await fakeQoderCn('#!/bin/sh\nexec sleep 30\n');
    const driver = new QoderCnCliDriver({ bin });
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
