import type { RuntimeEvent } from "@botmaestro/protocol";
import { describe, expect, it } from "vitest";
import {
  finalizedTurnIdsFromLines,
  linesToItems,
  shouldSkipReplayedRuntime,
  upsertToolStep,
} from "../src/chat-items.js";
import type { TranscriptLine } from "../src/api.js";

describe("chat-items", () => {
  it("aggregates transcript into assistant turn bubble", () => {
    const lines: TranscriptLine[] = [
      {
        kind: "message",
        role: "user",
        text: "hi",
        ts: "2026-01-01T00:00:00.000Z",
      },
      {
        kind: "runtime",
        sseId: "1",
        event: {
          v: 1,
          type: "message.delta",
          threadId: "work:eng",
          turnId: "t1",
          delta: "Hello",
        },
      },
      {
        kind: "runtime",
        sseId: "2",
        event: {
          v: 1,
          type: "turn.completed",
          threadId: "work:eng",
          turnId: "t1",
        },
      },
    ];
    const items = linesToItems(lines);
    expect(items).toHaveLength(2);
    expect(items[1]?.id).toBe("turn-t1");
    expect(items[1]?.text).toBe("Hello");
  });

  it("propagates timestamps to items for the msg-meta row", () => {
    const lines: TranscriptLine[] = [
      {
        kind: "message",
        role: "user",
        text: "hi",
        ts: "2026-11-27T14:00:00.000Z",
      },
      {
        kind: "runtime",
        sseId: "1",
        event: {
          v: 1,
          type: "message.delta",
          threadId: "work:eng",
          turnId: "t1",
          delta: "Hello",
          ts: "2026-11-27T14:01:24.000Z",
        },
      },
      {
        kind: "runtime",
        sseId: "2",
        event: {
          v: 1,
          type: "turn.completed",
          threadId: "work:eng",
          turnId: "t1",
          ts: "2026-11-27T14:01:30.000Z",
        },
      },
    ];
    const items = linesToItems(lines);
    expect(items[0]?.ts).toBe("2026-11-27T14:00:00.000Z");
    expect(items[1]?.ts).toBe("2026-11-27T14:01:30.000Z");
  });

  it("surfaces engine.unavailable as system item", () => {
    const lines: TranscriptLine[] = [
      {
        kind: "runtime",
        sseId: "3",
        event: {
          v: 1,
          type: "engine.unavailable",
          engine: "cursor",
          reason: "未找到 Cursor Agent CLI",
          threadId: "work:eng",
          turnId: "t2",
        },
      },
    ];
    const items = linesToItems(lines);
    expect(items).toHaveLength(1);
    expect(items[0]?.role).toBe("system");
    expect(items[0]?.eventKind).toBe("engine.unavailable");
    expect(items[0]?.text).toContain("Cursor Agent");
  });

  it("skips SSE replay for finalized turns", () => {
    const lines: TranscriptLine[] = [
      {
        kind: "runtime",
        sseId: "2",
        event: {
          v: 1,
          type: "turn.completed",
          threadId: "work:eng",
          turnId: "t1",
        },
      },
    ];
    const finalized = finalizedTurnIdsFromLines(lines);
    const replayDelta: RuntimeEvent = {
      v: 1,
      type: "message.delta",
      threadId: "work:eng",
      turnId: "t1",
      delta: "dup",
    };
    expect(shouldSkipReplayedRuntime(replayDelta, finalized)).toBe(true);
    expect(finalized.has("t1")).toBe(true);
  });

  it("replays of tool.invoked for finalized turns are skipped too", () => {
    const finalized = new Set(["t1"]);
    const replayTool: RuntimeEvent = {
      v: 1,
      type: "tool.invoked",
      threadId: "work:eng",
      turnId: "t1",
      toolName: "Bash",
      summary: "dup",
    };
    expect(shouldSkipReplayedRuntime(replayTool, finalized)).toBe(true);
  });

  it("aggregates tool.invoked into steps attached to the turn bubble", () => {
    const lines: TranscriptLine[] = [
      {
        kind: "runtime",
        sseId: "1",
        event: {
          v: 1,
          type: "tool.invoked",
          threadId: "work:eng",
          turnId: "t1",
          toolName: "Bash",
          summary: "bash -lc pwd",
          input: "bash -lc pwd",
          stepKey: "item_1",
        },
      },
      {
        kind: "runtime",
        sseId: "2",
        event: {
          v: 1,
          type: "tool.invoked",
          threadId: "work:eng",
          turnId: "t1",
          toolName: "tool",
          summary: "工具执行完成",
          output: "/Users/demo/project/bot\n",
          stepKey: "item_1",
        },
      },
      {
        kind: "runtime",
        sseId: "3",
        event: {
          v: 1,
          type: "message.delta",
          threadId: "work:eng",
          turnId: "t1",
          delta: "done",
        },
      },
      {
        kind: "runtime",
        sseId: "4",
        event: {
          v: 1,
          type: "turn.completed",
          threadId: "work:eng",
          turnId: "t1",
        },
      },
    ];
    const items = linesToItems(lines);
    expect(items).toHaveLength(1);
    const turn = items[0]!;
    expect(turn.id).toBe("turn-t1");
    expect(turn.steps).toHaveLength(1);
    const step = turn.steps![0]!;
    expect(step.toolName).toBe("Bash");
    expect(step.input).toBe("bash -lc pwd");
    expect(step.output).toBe("/Users/demo/project/bot\n");
  });

  it("upsertToolStep appends distinct steps and merges updates by stepKey", () => {
    const invoke = (patch: Partial<RuntimeEvent> & { type: "tool.invoked" }) =>
      patch as Extract<RuntimeEvent, { type: "tool.invoked" }>;
    let steps = upsertToolStep([], invoke({
      v: 1, type: "tool.invoked", threadId: "x", turnId: "t",
      toolName: "Bash", summary: "ls", stepKey: "a",
    }));
    steps = upsertToolStep(steps, invoke({
      v: 1, type: "tool.invoked", threadId: "x", turnId: "t",
      toolName: "tool", summary: "完成", output: "out", failed: true,
      exitCode: 2, stepKey: "a",
    }));
    steps = upsertToolStep(steps, invoke({
      v: 1, type: "tool.invoked", threadId: "x", turnId: "t",
      toolName: "Read", summary: "a.md", stepKey: "b",
    }));
    steps = upsertToolStep(steps, invoke({
      v: 1, type: "tool.invoked", threadId: "x", turnId: "t",
      toolName: "Grep", summary: "todo",
    }));
    expect(steps).toHaveLength(3);
    const first = steps[0]!;
    expect(first.toolName).toBe("Bash");
    expect(first.output).toBe("out");
    expect(first.failed).toBe(true);
    expect(first.exitCode).toBe(2);
    expect(steps[2]!.id).toBe("step-2");
  });
});