import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { DevinCliDriver } from "../src/cli-driver.js";

async function fakeDevin(script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bm-devin-driver-"));
  const bin = join(dir, "devin");
  await writeFile(bin, script, "utf8");
  await chmod(bin, 0o755);
  return bin;
}

async function runTurn(bin: string): Promise<RuntimeEvent[]> {
  const driver = new DevinCliDriver({ bin });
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

describe("DevinCliDriver.startTurn", () => {
  it("print stdout 在进程成功后作为最终回答提交", async () => {
    const bin = await fakeDevin('#!/bin/sh\nprintf "最终回答\\n"\n');
    const events = await runTurn(bin);
    expect(events.map((ev) => ev.type)).toEqual([
      "turn.started",
      "message.delta",
      "turn.completed",
    ]);
    expect(events[1]).toMatchObject({ type: "message.delta", delta: "最终回答" });
  });

  it("login canceled 归类为 AUTH_REQUIRED 而非普通退出码", async () => {
    const bin = await fakeDevin('#!/bin/sh\necho "Error: Login canceled" >&2\nexit 1\n');
    const events = await runTurn(bin);
    expect(events.at(-1)).toMatchObject({
      type: "turn.failed",
      code: "AUTH_REQUIRED",
    });
  });
});
