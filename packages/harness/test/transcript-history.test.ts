import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildTranscriptHistory } from "../src/domain/transcript-history.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { TranscriptStore } from "../src/persistence/transcript-store.js";

describe("buildTranscriptHistory", () => {
  it("replays user messages and completed assistant deltas", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-hist-"));
    await ensureDataLayout(dataDir);
    const store = new TranscriptStore(dataDir);
    const threadId = "work:eng";

    await store.append(threadId, {
      kind: "message",
      role: "user",
      text: "第一条",
      ts: "1",
    });
    await store.append(threadId, {
      kind: "runtime",
      sseId: "1",
      event: {
        v: 1,
        type: "message.delta",
        threadId,
        turnId: "t1",
        delta: "回复一",
      },
    });
    await store.append(threadId, {
      kind: "runtime",
      sseId: "2",
      event: {
        v: 1,
        type: "turn.completed",
        threadId,
        turnId: "t1",
      },
    });

    const history = await buildTranscriptHistory(store, threadId);
    expect(history).toEqual([
      { role: "user", content: "第一条" },
      { role: "assistant", content: "回复一" },
    ]);
  });
});