import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mapCodexRowToRuntime } from "../src/parse-jsonl.js";

const ctx = { threadId: "work:eng", turnId: "t1", botId: "eng" };

describe("mapCodexRowToRuntime", () => {
  it("maps turn.failed from fixture", async () => {
    const raw = await readFile(
      join(process.cwd(), "../../../docs/engines/fixtures/codex-exec-failed-sample.jsonl"),
      "utf8",
    );
    const events = raw
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => mapCodexRowToRuntime(JSON.parse(line), ctx));
    expect(events.some((e) => e.type === "turn.failed")).toBe(true);
    const fail = events.find((e) => e.type === "turn.failed");
    expect(fail && fail.type === "turn.failed" && fail.messageZh).toContain(
      "SUB2API",
    );
  });
});