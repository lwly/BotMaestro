import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  mapCodeBuddyJsonlText,
  mapCodeBuddyRowToRuntime,
  type MapCodeBuddyStats,
} from "../src/parse-jsonl.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const fixtures = join(__dir, "../../../../docs/engines/fixtures");
const ctx = { threadId: "work:cb", turnId: "t1", botId: "cb-bot" };

async function loadFixture(name: string): Promise<string> {
  return readFile(join(fixtures, name), "utf8");
}

describe("mapCodeBuddyRowToRuntime", () => {
  it("maps success fixture to deltas, tools, and turn.completed", async () => {
    const events = mapCodeBuddyJsonlText(
      await loadFixture("codebuddy-stream-success-sample.jsonl"),
      ctx,
    );
    const types = events.map((e) => e.type);
    expect(types).toContain("message.delta");
    expect(types).toContain("tool.invoked");
    expect(types).toContain("turn.completed");
    const deltas = events
      .filter((e) => e.type === "message.delta")
      .map((e) => (e.type === "message.delta" ? e.delta : ""));
    expect(deltas.some((d) => d.includes("Harness"))).toBe(true);
    expect(events.some((e) => e.type === "tool.invoked" && e.toolName === "Bash")).toBe(
      true,
    );
    expect(events.some((e) => e.type === "tool.invoked" && e.toolName === "Read")).toBe(
      true,
    );
  });

  it("maps failed fixture to turn.failed", async () => {
    const events = mapCodeBuddyJsonlText(
      await loadFixture("codebuddy-stream-failed-sample.jsonl"),
      ctx,
    );
    expect(events.some((e) => e.type === "turn.failed")).toBe(true);
    const fail = events.find((e) => e.type === "turn.failed");
    expect(fail && fail.type === "turn.failed" && fail.messageZh).toMatch(
      /Not logged in|error_during_execution/,
    );
  });

  it("counts unknown top-level types without emitting events", () => {
    const stats: MapCodeBuddyStats = { unhandledTypes: {} };
    const events = mapCodeBuddyRowToRuntime({ type: "future.event" }, ctx, stats);
    expect(events).toEqual([]);
    expect(stats.unhandledTypes["future.event"]).toBe(1);
  });
});
