import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dedupKeyOf, threadIdToFileStem } from "@botmaestro/protocol";
import type { RuntimeEvent } from "@botmaestro/protocol";
import {
  EventHub,
  SeenKeys,
  dedupeBySeenKeys,
  type RuntimeOutbound,
} from "../src/events/event-hub.js";
import { TranscriptStore } from "../src/persistence/transcript-store.js";

function makeEvent(partial: Partial<RuntimeEvent> & { type: string }): RuntimeEvent {
  return {
    v: 1,
    threadId: "sess-dedup-demo",
    turnId: "turn-1",
    ts: "2026-01-01T00:00:00.000Z",
    ...partial,
  } as RuntimeEvent;
}

describe("EventHub.publish 幂等键", () => {
  it("attaches dedupKey to events with turnId and persists it", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-dedup-"));
    const store = new TranscriptStore(dataDir);
    const hub = new EventHub(store);

    const received: RuntimeOutbound[] = [];
    hub.subscribe("sess-dedup-demo", (ev) => received.push(ev));

    const out = await hub.publish(
      "sess-dedup-demo",
      makeEvent({ type: "approval.required", approvalId: "a1", kind: "command", payload: {} }),
    );

    expect(out.sseId).toBe("1");
    expect(out.dedupKey).toBe("sess-dedup-demo:turn-1:approval.required:1");
    expect(received).toHaveLength(1);
    expect(received[0]!.dedupKey).toBe(out.dedupKey);

    // 落盘事件同样携带 dedupKey，重放路径可去重
    const lines = await store.readAll("sess-dedup-demo");
    expect(lines).toHaveLength(1);
    const persisted = lines[0]!;
    expect(persisted.kind).toBe("runtime");
    if (persisted.kind === "runtime") {
      expect(persisted.event.dedupKey).toBe(out.dedupKey);
    }
  });

  it("leaves dedupKey undefined when skeleton fields are missing", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-dedup-"));
    const store = new TranscriptStore(dataDir);
    const hub = new EventHub(store);

    const out = await hub.publish("sess-dedup-demo", {
      v: 1,
      type: "turn.queued",
      threadId: "sess-dedup-demo",
      position: 1,
    } as RuntimeEvent);

    expect(out.sseId).toBe("1");
    expect(out.dedupKey).toBeUndefined();
  });

  it("keeps dedupKey stable across seq restart hydration", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-dedup-"));
    const store = new TranscriptStore(dataDir);
    const hub = new EventHub(store);
    const first = await hub.publish(
      "sess-dedup-demo",
      makeEvent({ type: "turn.completed" }),
    );
    expect(first.dedupKey).toBe("sess-dedup-demo:turn-1:turn.completed:1");
    // seq 从 transcript 恢复后下一事件不重号
    const hub2 = new EventHub(store);
    await hub2.publish("sess-dedup-demo", makeEvent({ type: "turn.started", botId: "b1" }));
    const lines = await store.readAll("sess-dedup-demo");
    const last = lines.at(-1)!;
    expect(last.kind).toBe("runtime");
    if (last.kind === "runtime") {
      expect(last.event.dedupKey).toBe("sess-dedup-demo:turn-1:turn.started:2");
    }
  });
});

describe("订阅侧去重（SeenKeys / dedupeBySeenKeys）", () => {
  it("drops duplicate events and passes keyless events through", () => {
    const seen = new SeenKeys();
    const received: string[] = [];
    const sub = dedupeBySeenKeys(seen, (ev) => received.push(ev.dedupKey ?? "<none>"));

    const base = makeEvent({ type: "approval.required", approvalId: "a1", kind: "command", payload: {} });
    const dup = { ...base, dedupKey: "s:t:approval.required:1", sseId: "1" } as RuntimeOutbound;
    const replay = { ...base, dedupKey: "s:t:approval.required:1", sseId: "2" } as RuntimeOutbound;
    const keyless = { ...base, dedupKey: undefined, sseId: "3" } as RuntimeOutbound;

    sub(dup);
    sub(replay); // 重放补发的同键事件被吞掉
    sub(keyless); // 无键事件放行

    expect(received).toEqual(["s:t:approval.required:1", "<none>"]);
  });
});

describe("TranscriptStore.readTurnEvents 索引", () => {
  it("returns only the requested turn's runtime events across interleaved lines", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-turnidx-"));
    const store = new TranscriptStore(dataDir);
    const threadId = "sess-turnidx";

    await store.append(threadId, { kind: "message", role: "user", text: "开工", ts: "1" });
    await store.append(threadId, {
      kind: "runtime", sseId: "1", event: makeEvent({ type: "turn.started", turnId: "turn-a", botId: "b1" }),
    });
    await store.append(threadId, {
      kind: "runtime", sseId: "2", event: makeEvent({ type: "message.delta", turnId: "turn-a", delta: "你好" }),
    });
    await store.append(threadId, {
      kind: "runtime", sseId: "3", event: makeEvent({ type: "turn.started", turnId: "turn-b", botId: "b2" }),
    });
    await store.append(threadId, {
      kind: "runtime", sseId: "4", event: makeEvent({ type: "message.delta", turnId: "turn-b", delta: "世界" }),
    });
    await store.append(threadId, {
      kind: "runtime", sseId: "5", event: makeEvent({ type: "turn.completed", turnId: "turn-b" }),
    });
    await store.append(threadId, {
      kind: "runtime", sseId: "6", event: makeEvent({ type: "turn.completed", turnId: "turn-a" }),
    });

    const turnA = await store.readTurnEvents(threadId, "turn-a");
    expect(turnA.map((r) => r.event.type)).toEqual(["turn.started", "message.delta", "turn.completed"]);
    expect(turnA.map((r) => r.sseId)).toEqual(["1", "2", "6"]);

    const turnB = await store.readTurnEvents(threadId, "turn-b");
    expect(turnB.map((r) => r.event.type)).toEqual(["turn.started", "message.delta", "turn.completed"]);
    expect(turnB.map((r) => r.sseId)).toEqual(["3", "4", "5"]);

    // turn 文本聚合与 readTurnText 语义一致
    const text = turnA
      .filter((r) => r.event.type === "message.delta")
      .map((r) => (r.event as { delta: string }).delta)
      .join("");
    expect(text).toBe("你好");
  });

  it("handles a 10k+ line transcript with index hits instead of full re-scans", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-turnbig-"));
    const store = new TranscriptStore(dataDir);
    const threadId = "sess-turnbig";
    const threadsDir = join(dataDir, "threads");
    await mkdir(threadsDir, { recursive: true });
    const fp = join(threadsDir, `${threadIdToFileStem(threadId)}.ndjson`);

    // 直接写 12,000 行：turn-big 承载 1 万条 delta，turn-head / turn-tail 夹在两端
    const parts: string[] = [
      JSON.stringify({
        kind: "runtime",
        sseId: "1",
        event: makeEvent({ type: "turn.started", turnId: "turn-head", botId: "b0" }),
      }),
      JSON.stringify({
        kind: "runtime",
        sseId: "2",
        event: makeEvent({ type: "turn.completed", turnId: "turn-head" }),
      }),
    ];
    for (let i = 0; i < 10_000; i++) {
      parts.push(
        JSON.stringify({
          kind: "runtime",
          sseId: String(3 + i),
          event: makeEvent({ type: "message.delta", turnId: "turn-big", delta: "x" }),
        }),
      );
    }
    parts.push(
      JSON.stringify({
        kind: "runtime",
        sseId: "10003",
        event: makeEvent({ type: "turn.completed", turnId: "turn-big" }),
      }),
    );
    await writeFile(fp, `${parts.join("\n")}\n`, "utf8");

    expect(store.turnIndexStats.rebuilds).toBe(0);

    const head = await store.readTurnEvents(threadId, "turn-head");
    expect(head.map((r) => r.event.type)).toEqual(["turn.started", "turn.completed"]);
    expect(store.turnIndexStats.rebuilds).toBe(1); // 全量建索引只发生一次

    // 再次查询：索引命中，不重扫
    const big = await store.readTurnEvents(threadId, "turn-big");
    expect(big).toHaveLength(10_001);
    expect(store.turnIndexStats.rebuilds).toBe(1);
    expect(store.turnIndexStats.indexHits).toBe(2); // turn-head + turn-big 两次命中
    expect(store.turnIndexStats.indexMisses).toBe(0);

    const text = big
      .filter((r) => r.event.type === "message.delta")
      .map((r) => (r.event as { delta: string }).delta)
      .join("");
    expect(text).toBe("x".repeat(10_000));

    // 追加新 turn：只增量扫描新行
    await store.append(threadId, {
      kind: "runtime", sseId: "10004", event: makeEvent({ type: "turn.started", turnId: "turn-tail", botId: "b9" }),
    });
    await store.append(threadId, {
      kind: "runtime", sseId: "10005", event: makeEvent({ type: "turn.completed", turnId: "turn-tail" }),
    });
    const tail = await store.readTurnEvents(threadId, "turn-tail");
    expect(tail.map((r) => r.event.type)).toEqual(["turn.started", "turn.completed"]);
    expect(store.turnIndexStats.rebuilds).toBe(1); // 依然没有第二次全量
    expect(store.turnIndexStats.incrementalLines).toBe(2);
  });

  it("resets the index when the file is truncated or cleared", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-turncut-"));
    const store = new TranscriptStore(dataDir);
    const threadId = "sess-turncut";
    const threadsDir = join(dataDir, "threads");
    await mkdir(threadsDir, { recursive: true });
    const fp = join(threadsDir, `${threadIdToFileStem(threadId)}.ndjson`);

    await store.append(threadId, {
      kind: "runtime", sseId: "1", event: makeEvent({ type: "turn.completed", turnId: "turn-1" }),
    });
    expect((await store.readTurnEvents(threadId, "turn-1")).length).toBe(1);
    expect(store.turnIndexStats.rebuilds).toBe(1);

    // 截断/轮转：换成明显更短的文件（去掉 ts），旧索引整体失效
    await writeFile(
      fp,
      `${JSON.stringify({
        kind: "runtime",
        sseId: "1",
        event: { v: 1, type: "turn.started", threadId, turnId: "turn-2", botId: "b1" },
      })}\n`,
      "utf8",
    );
    const turn2 = await store.readTurnEvents(threadId, "turn-2");
    expect(turn2.map((r) => r.event.type)).toEqual(["turn.started"]);
    expect(store.turnIndexStats.rebuilds).toBe(2);
    expect(await store.readTurnEvents(threadId, "turn-1")).toEqual([]);

    // clear() 主动重置索引
    await store.clear(threadId);
    expect(await store.readTurnEvents(threadId, "turn-2")).toEqual([]);

    // 文件不存在时返回空且不再残留索引
    expect(await store.readTurnEvents(threadId, "turn-1")).toEqual([]);
    expect(store.turnIndexStats.rebuilds).toBe(2);
  });
});

describe("dedupKeyOf", () => {
  it("produces the documented stable format", () => {
    expect(dedupKeyOf("s1", "t1", "approval.required", 7)).toBe(
      "s1:t1:approval.required:7",
    );
    expect(dedupKeyOf("s1", "", "turn.started", 7)).toBeUndefined();
  });
});
