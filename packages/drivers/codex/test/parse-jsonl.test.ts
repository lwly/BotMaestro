import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  mapCodexJsonlText,
  mapCodexRowToRuntime,
  type MapCodexStats,
} from "../src/parse-jsonl.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const fixtures = join(__dir, "../../../../docs/engines/fixtures");

const ctx = { threadId: "work:eng", turnId: "t1", botId: "eng" };

async function loadFixture(name: string): Promise<string> {
  return readFile(join(fixtures, name), "utf8");
}

describe("mapCodexRowToRuntime", () => {
  it("maps turn.failed from recorded failure fixture", async () => {
    const events = mapCodexJsonlText(await loadFixture("codex-exec-failed-sample.jsonl"), ctx);
    expect(events.some((e) => e.type === "turn.failed")).toBe(true);
    const fail = events.find((e) => e.type === "turn.failed");
    expect(fail && fail.type === "turn.failed" && fail.messageZh).toContain(
      "SUB2API",
    );
  });

  it("maps success schema fixture to assistant text, tools, and turn.completed", async () => {
    const events = mapCodexJsonlText(
      await loadFixture("codex-exec-success-sample.jsonl"),
      ctx,
    );
    const types = events.map((e) => e.type);
    expect(types).toContain("turn.started");
    expect(types).toContain("turn.completed");
    expect(types.filter((t) => t === "tool.invoked").length).toBeGreaterThanOrEqual(3);
    const deltas = events
      .filter((e) => e.type === "message.delta")
      .map((e) => (e.type === "message.delta" ? e.delta : ""));
    expect(deltas.some((d) => d.includes("BotMaestro 是用 Harness"))).toBe(true);
    expect(deltas.some((d) => d.includes("/Users/demo/project/bot"))).toBe(true);
    expect(events.some((e) => e.type === "tool.invoked" && e.toolName === "FileChange")).toBe(
      true,
    );
    expect(
      events.some(
        (e) => e.type === "tool.invoked" && e.toolName === "github/search_issues",
      ),
    ).toBe(true);
  });

  it("counts unknown top-level types without emitting events", () => {
    const stats: MapCodexStats = { unhandledTypes: {} };
    const events = mapCodexRowToRuntime({ type: "future.event" }, ctx, stats);
    expect(events).toEqual([]);
    expect(stats.unhandledTypes["future.event"]).toBe(1);
  });

  it("still maps legacy mock message.delta rows", () => {
    const events = mapCodexRowToRuntime(
      { type: "message.delta", delta: "hello" },
      ctx,
    );
    expect(events).toEqual([
      {
        v: 1,
        threadId: ctx.threadId,
        turnId: ctx.turnId,
        type: "message.delta",
        delta: "hello",
      },
    ]);
  });
});