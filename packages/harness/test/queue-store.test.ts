import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { QueueStore, type PersistedQueuedMessage } from "../src/persistence/queue-store.js";

function entry(queueId: string, enqueuedAt?: string): PersistedQueuedMessage {
  return {
    queueId,
    sessionId: "sess-t",
    messageId: `msg-${queueId}`,
    text: `text-${queueId}`,
    enqueuedAt: enqueuedAt ?? new Date().toISOString(),
  };
}

describe("QueueStore op 日志", () => {
  it("compact 与并发 add/del 串行化：压实期间的追加不被 rename 覆盖", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-qstore-"));
    const store = new QueueStore(dir);
    await store.add(entry("q1"));

    // 压实进行中追加 add/del：两者走同一条串行链，
    // 终态要么 q2 在压实后追加（存活），要么 q1 的 del 在压实后摘除（不复活）。
    const compacting = store.compact([entry("q1"), entry("q2")]);
    await store.add(entry("q2"));
    await store.remove("q1");
    await compacting;

    const live = await store.load();
    const ids = live.map((e) => e.queueId);
    expect(ids).toContain("q2");
    expect(ids).not.toContain("q1");
  });

  it("重放：add 按 queueId 去重、del 摘除、enqueuedAt 升序", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-qstore2-"));
    const store = new QueueStore(dir);
    await store.add(entry("q1", "2024-01-02T00:00:00Z"));
    await store.add(entry("q2", "2024-01-01T00:00:00Z"));
    await store.add(entry("q1", "2024-01-03T00:00:00Z"));
    await store.remove("q2");
    const live = await store.load();
    expect(live.map((e) => e.queueId)).toEqual(["q1"]);
    expect(live[0]?.enqueuedAt).toBe("2024-01-02T00:00:00Z");
  });
});
