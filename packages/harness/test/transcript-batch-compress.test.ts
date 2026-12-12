import { mkdir, mkdtemp, readFile, stat, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TranscriptStore, type TranscriptLine } from "../src/persistence/transcript-store.js";

function delta(turnId: string, text: string, sseId: string): TranscriptLine {
  return {
    kind: "runtime",
    sseId,
    event: { v: 1, type: "message.delta", threadId: "t", turnId, delta: text },
  };
}

function msg(text: string): TranscriptLine {
  return { kind: "message", role: "user", text, ts: new Date().toISOString() };
}

describe("transcript 批量写入", () => {
  it("delta 行批量合并落盘，await 在读之前保证可见", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tbatch-"));
    const store = new TranscriptStore(dir);
    // 连发 50 条 delta：等全部 promise 兑现后文件必须完整
    await Promise.all(
      Array.from({ length: 50 }, (_, i) => store.append("t", delta("turn1", `d${i}`, String(i + 1)))),
    );
    const raw = await readFile(join(dir, "threads", "t.ndjson"), "utf8");
    const lines = raw.trim().split("\n");
    expect(lines.length).toBe(50);
    expect(lines[0]).toContain("d0");
    expect(lines[49]).toContain("d49");
    await store.drain();
  });

  it("非 delta 行随到随写并带走缓冲，顺序不乱", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tbatch2-"));
    const store = new TranscriptStore(dir);
    const p1 = store.append("t", delta("turn1", "a", "1"));
    const p2 = store.append("t", msg("重要行"));
    const p3 = store.append("t", delta("turn1", "b", "2"));
    await Promise.all([p1, p2, p3]);
    const lines = await store.readAll("t");
    expect(lines.length).toBe(3);
    // 写入顺序与调用顺序一致：delta-a → message → delta-b
    expect(lines[0].kind).toBe("runtime");
    expect(lines[1].kind).toBe("message");
    expect(lines[2].kind).toBe("runtime");
    await store.drain();
  });

  it("appendBatch 一次落盘且与缓冲保序", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tbatch3-"));
    const store = new TranscriptStore(dir);
    const pending = store.append("t", delta("turn1", "先缓冲", "1"));
    await store.appendBatch("t", [msg("批量1"), msg("批量2")]);
    await pending;
    const lines = await store.readAll("t");
    expect(lines.length).toBe(3);
    expect(lines[0].kind).toBe("runtime");
    expect(lines[1].kind).toBe("message");
    await store.drain();
  });
});

describe("transcript 冷数据压缩", () => {
  it("超龄大文件压缩为 gz，读取透明合并；明文再现后新旧保序", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tgz-"));
    const store = new TranscriptStore(dir);
    const fp = join(dir, "threads", "cold.ndjson");
    await mkdir(join(dir, "threads"), { recursive: true });
    await writeFile(fp, "");
    // 造 70KB 的冷数据（mtime 8 天前）
    const old = Array.from({ length: 200 }, (_, i) =>
      JSON.stringify({ kind: "message", role: "user", text: `旧消息${i}${"x".repeat(500)}`, ts: "2020-01-01T00:00:00Z" }),
    ).join("\n") + "\n";
    await writeFile(fp, old);
    const past = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await utimes(fp, past, past);

    const result = await store.compressInactiveThreads();
    expect(result.compressed).toContain("cold.ndjson");
    // 明文删除，gz 存在且明显更小
    await expect(stat(fp)).rejects.toThrow();
    const gzSize = (await stat(`${fp}.gz`)).size;
    expect(gzSize).toBeLessThan(old.length / 3);

    // 读取透明：200 行全部可读
    const lines = await store.readAll("cold");
    expect(lines.length).toBe(200);

    // thread 复活：新明文写入后与归档合并保序（gz 旧 → 明文新）
    await store.append("cold", msg("新消息"));
    const merged = await store.readAll("cold");
    expect(merged.length).toBe(201);
    expect(merged[200].kind === "message" && merged[200].text).toBe("新消息");
    await store.drain();
  });

  it("新文件与小文件不压缩", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tgz2-"));
    const store = new TranscriptStore(dir);
    const fp = join(dir, "threads", "fresh.ndjson");
    await mkdir(join(dir, "threads"), { recursive: true });
    await writeFile(fp, `${JSON.stringify(msg("hi"))}\n`);
    const result = await store.compressInactiveThreads();
    expect(result.compressed).toEqual([]);
  });

  it("clear 同时删除明文与归档", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tgz3-"));
    const store = new TranscriptStore(dir);
    const fp = join(dir, "threads", "gone.ndjson");
    await mkdir(join(dir, "threads"), { recursive: true });
    const big = Array.from({ length: 100 }, (_, i) =>
      JSON.stringify({ kind: "message", role: "user", text: `m${i}${"y".repeat(800)}`, ts: "2020-01-01T00:00:00Z" }),
    ).join("\n") + "\n";
    await writeFile(fp, big);
    const past = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await utimes(fp, past, past);
    await store.compressInactiveThreads();
    await store.clear("gone");
    await expect(stat(`${fp}.gz`)).rejects.toThrow();
    expect(await store.readAll("gone")).toEqual([]);
  });
  it("压缩与并发 append 串行化：读后追加的行不丢", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tgzrace-"));
    const store = new TranscriptStore(dir);
    const fp = join(dir, "threads", "race.ndjson");
    await mkdir(join(dir, "threads"), { recursive: true });
    const big = Array.from({ length: 100 }, (_, i) =>
      JSON.stringify({ kind: "message", role: "user", text: `旧${i}${"z".repeat(800)}`, ts: "2020-01-01T00:00:00Z" }),
    ).join("\n") + "\n";
    await writeFile(fp, big);
    const past = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await utimes(fp, past, past);

    // 压缩进行中复活该 thread：append 与 compress 走同一串行队列，
    // 无论先后顺序，全部 101 行都必须可读（gz 旧 / 明文新分段合并）。
    const compressing = store.compressInactiveThreads();
    await store.append("race", msg("复活后的新行"));
    await compressing;
    const lines = await store.readAll("race");
    expect(lines.length).toBe(101);
    expect(lines.some((l) => l.kind === "message" && l.text === "复活后的新行")).toBe(true);
    await store.drain();
  });

  it("unlink 前崩溃造成的 gz/明文重叠，再次压缩不累积重复行", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tgzoverlap-"));
    const store = new TranscriptStore(dir);
    const fp = join(dir, "threads", "ovr.ndjson");
    await mkdir(join(dir, "threads"), { recursive: true });
    const oldLines = Array.from({ length: 100 }, (_, i) =>
      JSON.stringify({ kind: "message", role: "user", text: `旧${i}${"w".repeat(800)}`, ts: "2020-01-01T00:00:00Z" }),
    );
    await writeFile(fp, oldLines.join("\n") + "\n");
    const past = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await utimes(fp, past, past);
    await store.compressInactiveThreads();
    await expect(stat(fp)).rejects.toThrow();

    // 模拟「rename gz 成功、unlink 明文前崩溃」后明文继续追加：
    // 明文 = 旧 100 行（与 gz 尾部重叠）+ 2 行新行
    const newLines = [
      JSON.stringify({ kind: "message", role: "user", text: "新行1", ts: "2020-01-02T00:00:00Z" }),
      JSON.stringify({ kind: "message", role: "user", text: "新行2", ts: "2020-01-03T00:00:00Z" }),
    ];
    await writeFile(fp, [...oldLines, ...newLines].join("\n") + "\n");
    await utimes(fp, past, past);

    // 再压缩：合并后旧行只出现一次，总行数 102
    const result = await store.compressInactiveThreads();
    expect(result.compressed).toContain("ovr.ndjson");
    const lines = await store.readAll("ovr");
    expect(lines.length).toBe(102);
    expect(lines.filter((l) => l.kind === "message" && l.text.startsWith("旧0")).length).toBe(1);
    expect(lines[100]).toMatchObject({ kind: "message", text: "新行1" });
    expect(lines[101]).toMatchObject({ kind: "message", text: "新行2" });
    await store.drain();
  });

  it("正常分段（无重叠）合并不受影响", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tgznormal-"));
    const store = new TranscriptStore(dir);
    const fp = join(dir, "threads", "seg.ndjson");
    await mkdir(join(dir, "threads"), { recursive: true });
    const oldLines = Array.from({ length: 100 }, (_, i) =>
      JSON.stringify({ kind: "message", role: "user", text: `旧${i}${"v".repeat(800)}`, ts: "2020-01-01T00:00:00Z" }),
    );
    await writeFile(fp, oldLines.join("\n") + "\n");
    const past = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await utimes(fp, past, past);
    await store.compressInactiveThreads();

    // 正常复活：明文只有新行（与 gz 无重叠），再压缩后总数 100+2
    await store.append("seg", { kind: "message", role: "user", text: "复活新行1", ts: "2024-01-01T00:00:00Z" });
    await store.append("seg", { kind: "message", role: "user", text: "复活新行2", ts: "2024-01-01T00:00:01Z" });
    await store.drain();
    // 把新明文也伪装成超龄
    await utimes(fp, past, past);
    await store.compressInactiveThreads();
    const lines = await store.readAll("seg");
    expect(lines.length).toBe(102);
    expect(lines[100]).toMatchObject({ kind: "message", text: "复活新行1" });
    await store.drain();
  });

  it("readTurnEvents 明文索引未命中时回落 gz 归档；跨边界回合合并", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-tgzturn-"));
    const store = new TranscriptStore(dir);
    const fp = join(dir, "threads", "revive.ndjson");
    await mkdir(join(dir, "threads"), { recursive: true });
    const old = Array.from({ length: 100 }, (_, i) =>
      JSON.stringify({
        kind: "runtime",
        sseId: String(i + 1),
        event: { v: 1, type: "message.delta", threadId: "revive", turnId: "archived-turn", delta: `d${i}${"q".repeat(800)}` },
      }),
    ).join("\n") + "\n";
    await writeFile(fp, old);
    const past = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await utimes(fp, past, past);
    await store.compressInactiveThreads();
    await expect(stat(fp)).rejects.toThrow();

    // thread 复活：写入新明文后，旧 turn 的事件只在 gz 里——索引未命中须回落归档
    await store.append("revive", msg("复活"));
    const events = await store.readTurnEvents("revive", "archived-turn");
    expect(events.length).toBe(100);
    expect(events[0]?.event.type).toBe("message.delta");
    await store.drain();
  });
});

