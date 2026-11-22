import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  mapCursorJsonlText,
  mapCursorRowToRuntime,
  type MapCursorStats,
} from "../src/parse-jsonl.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const fixtures = join(__dir, "../../../../docs/engines/fixtures");
const ctx = { threadId: "work:cursor", turnId: "t1", botId: "cursor-bot" };

async function loadFixture(name: string): Promise<string> {
  return readFile(join(fixtures, name), "utf8");
}

describe("mapCursorRowToRuntime", () => {
  it("maps success fixture to deltas, tools, and turn.completed", async () => {
    const events = mapCursorJsonlText(
      await loadFixture("cursor-agent-success-sample.jsonl"),
      ctx,
    );
    const types = events.map((e) => e.type);
    expect(types).toContain("message.delta");
    expect(types).toContain("tool.invoked");
    expect(types).toContain("turn.completed");
    const deltas = events
      .filter((e) => e.type === "message.delta")
      .map((e) => (e.type === "message.delta" ? e.delta : ""));
    expect(deltas.join("")).toContain("Harness");
    expect(
      events.some((e) => e.type === "tool.invoked" && e.toolName === "Read"),
    ).toBe(true);
    expect(
      events.some((e) => e.type === "tool.invoked" && e.toolName === "Shell"),
    ).toBe(true);
  });

  it("maps failed fixture to turn.failed", async () => {
    const events = mapCursorJsonlText(
      await loadFixture("cursor-agent-failed-sample.jsonl"),
      ctx,
    );
    expect(events.some((e) => e.type === "turn.failed")).toBe(true);
    const fail = events.find((e) => e.type === "turn.failed");
    expect(fail && fail.type === "turn.failed" && fail.messageZh).toContain(
      "CURSOR_API_KEY",
    );
  });

  it("counts unknown top-level types without emitting events", () => {
    const stats: MapCursorStats = { unhandledTypes: {} };
    const events = mapCursorRowToRuntime({ type: "future.event" }, ctx, stats);
    expect(events).toEqual([]);
    expect(stats.unhandledTypes["future.event"]).toBe(1);
  });
});
