import type { RuntimeEvent } from "@botmaestro/protocol";
import { describe, expect, it } from "vitest";
import {
  finalizedTurnIdsFromLines,
  linesToItems,
  shouldSkipReplayedRuntime,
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
});