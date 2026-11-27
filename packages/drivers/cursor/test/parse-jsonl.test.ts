import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RuntimeEvent } from "@botmaestro/protocol";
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

  it("carries full input on started tool_call rows", async () => {
    const events = mapCursorJsonlText(
      await loadFixture("cursor-agent-success-sample.jsonl"),
      ctx,
    );
    const tools = events.filter(
      (e) => e.type === "tool.invoked",
    ) as Extract<RuntimeEvent, { type: "tool.invoked" }>[];
    const started = tools.find(
      (e) => e.toolName === "Shell" && e.summary === "pwd",
    );
    expect(started?.stepKey).toBe("cursor:shellToolCall:pwd");
    expect(started?.input).toBe("pwd");
    // completed 行不带 args，不重复发步骤事件
    expect(tools.filter((e) => e.toolName === "Shell")).toHaveLength(1);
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
