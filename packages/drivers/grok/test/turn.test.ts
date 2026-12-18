import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { GrokCliDriver } from "../src/cli-driver.js";

async function fakeGrok(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-grok-driver-"));
  const bin = join(dir, "grok");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new GrokCliDriver({ bin });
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

describe("GrokCliDriver.startTurn", () => {
  it("text 事件在正常退出后映射为完整回合", async () => {
    const bin = await fakeGrok(
      '#!/bin/sh\n' +
        'echo \'{"type":"text","text":"好的"}\'\n' +
        'echo \'{"type":"text","text":"，完成"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.map((ev) => ev.type)).toEqual([
      "turn.started",
      "message.delta",
      "message.delta",
      "turn.completed",
    ]);
    expect(events[1]).toMatchObject({ type: "message.delta", delta: "好的" });
  });

  it("error 事件映射为 turn.failed", async () => {
    const bin = await fakeGrok(
      '#!/bin/sh\n' +
        'echo \'{"type":"error","message":"rate limited"}\'\n' +
        'exit 1\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "GROK_ERROR",
      messageZh: "rate limited",
    });
  });

  it("工具事件带摘要与 stepKey", async () => {
    const bin = await fakeGrok(
      '#!/bin/sh\n' +
        'echo \'{"type":"tool_use","id":"c1","toolName":"shell","input":{"command":"ls"}}\'\n' +
        'echo \'{"type":"text","text":"done"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events[1]).toMatchObject({
      type: "tool.invoked",
      toolName: "shell",
      summary: "ls",
      input: "ls",
      stepKey: "grok:c1",
    });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("未产出终态记录但正常退出时按完成处理", async () => {
    const bin = await fakeGrok(
      '#!/bin/sh\n' +
        'echo \'{"type":"thought","text":"thinking"}\'\n',
    );
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.completed" });
  });

  it("无 JSON 输出的非零退出报退出码", async () => {
    const bin = await fakeGrok('#!/bin/sh\necho "boom" >&2\nexit 3\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "EXIT_3" });
  });

  it("中断回合发出 INTERRUPTED", async () => {
    const bin = await fakeGrok('#!/bin/sh\nexec sleep 30\n');
    const driver = new GrokCliDriver({ bin });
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
