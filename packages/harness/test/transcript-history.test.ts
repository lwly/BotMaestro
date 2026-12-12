import { appendFile, mkdtemp } from "node:fs/promises";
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
    const sessionId = "sess-hist-demo";

    await store.append(sessionId, {
      kind: "message",
      role: "user",
      text: "第一条",
      ts: "1",
    });
    await store.append(sessionId, {
      kind: "runtime",
      sseId: "1",
      event: {
        v: 1,
        type: "message.delta",
        threadId: sessionId,
        turnId: "t1",
        delta: "回复一",
      },
    });
    await store.append(sessionId, {
      kind: "runtime",
      sseId: "2",
      event: {
        v: 1,
        type: "turn.completed",
        threadId: sessionId,
        turnId: "t1",
      },
    });

    const history = await buildTranscriptHistory(store, sessionId);
    expect(history).toEqual([
      { role: "user", content: "第一条" },
      { role: "assistant", content: "回复一" },
    ]);
  });

  it("excludeMessageId 排除本轮用户消息但保留后来写入的上轮回复", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-hist-exclude-"));
    await ensureDataLayout(dataDir);
    const store = new TranscriptStore(dataDir);
    const sessionId = "sess-hist-exclude";

    await store.append(sessionId, {
      kind: "message",
      role: "user",
      text: "A 的问题",
      ts: "1",
    });
    await store.append(sessionId, {
      kind: "runtime",
      sseId: "1",
      event: {
        v: 1,
        type: "message.delta",
        threadId: sessionId,
        turnId: "turn-a",
        delta: "A 的回答",
      },
    });
    await store.append(sessionId, {
      kind: "runtime",
      sseId: "2",
      event: {
        v: 1,
        type: "turn.completed",
        threadId: sessionId,
        turnId: "turn-a",
      },
    });
    await store.append(sessionId, {
      kind: "message",
      role: "user",
      text: "B 的问题",
      ts: "2",
      messageId: "msg-b",
    });

    await expect(
      buildTranscriptHistory(store, sessionId, { excludeMessageId: "msg-b" }),
    ).resolves.toEqual([
      { role: "user", content: "A 的问题" },
      { role: "assistant", content: "A 的回答" },
    ]);
  });

  it("跳过单行损坏数据，不让整个会话不可读", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-hist-corrupt-"));
    await ensureDataLayout(dataDir);
    const store = new TranscriptStore(dataDir);
    const sessionId = "sess-hist-corrupt";
    await store.append(sessionId, {
      kind: "runtime",
      sseId: "1",
      event: {
        v: 1,
        type: "turn.completed",
        threadId: sessionId,
        turnId: "t1",
      },
    });
    await appendFile(
      join(dataDir, "threads", `${sessionId}.ndjson`),
      '{"kind":"runtime","sseId":"bad","event":{"turnId":"t1"',
      "utf8",
    );

    const lines = await store.readAll(sessionId);
    expect(lines).toHaveLength(1);
    await expect(store.readTurnEvents(sessionId, "t1")).resolves.toHaveLength(1);
  });
});
