import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dedupKeyOf, threadIdToFileStem } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import { PendingApprovalsStore } from "../src/persistence/pending-approvals-store.js";
import { TranscriptStore } from "../src/persistence/transcript-store.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function pollUntil(
  predicate: () => Promise<boolean>,
  timeoutMs = 5_000,
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await sleep(40);
  }
  return false;
}

type RuntimeLine = {
  kind: string;
  event?: { type?: string; approvalId?: string; decision?: string; code?: string };
};

/** 边界探测 1：审批 deadline 已过才 load —— 应立即 deny（APPROVAL_TIMEOUT）而非悬挂。 */
describe("边界探测：重启间隙审批超时到期", () => {
  it("deadline 已过的 pending 行 load 后立即超时拒绝，不悬挂", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-edge-deadline-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);

    // 直接手工落一条已过期 pending 行（threadId 用 seed 会话，driver 可解析）
    const store = new PendingApprovalsStore(dataDir);
    const threadId = "sess-seed-work-eng";
    const approvalId = "edge-expired-approval";
    const past = new Date(Date.now() - 60_000).toISOString();
    await store.appendPending({
      approvalId,
      threadId,
      turnId: "edge-turn-1",
      required: {
        v: 1,
        type: "approval.required",
        threadId,
        turnId: "edge-turn-1",
        approvalId,
        kind: "command",
        payload: { cmd: "pnpm test", cwd: dataDir },
      } as never,
      deadlineAt: past,
      recordedAt: past,
    });

    const config = loadConfig({ dataDir, approvalTimeoutMs: 60_000 });
    const ctx = await AppContext.create(config);

    // load 时剩余时间为负 → timer(0) 立即走超时拒绝路径
    const denied = await pollUntil(async () => {
      const lines = await ctx.transcripts.readAll(threadId);
      return (
        lines.some(
          (l) =>
            l.kind === "runtime" &&
            l.event?.type === "approval.resolved" &&
            l.event?.approvalId === approvalId &&
            l.event?.decision === "deny",
        ) &&
        lines.some(
          (l) =>
            l.kind === "runtime" &&
            l.event?.type === "turn.failed" &&
            l.event?.code === "APPROVAL_TIMEOUT",
        )
      );
    }, 5_000);
    expect(denied).toBe(true);
    expect(await store.listPending()).toHaveLength(0);

    await ctx.shutdown();
  }, 15_000);
});

/** 边界探测 2：transcript 文件被外部截断（含残缺末行）后 readTurnEvents 不崩溃。 */
describe("边界探测：外部截断后 readTurnEvents", () => {
  it("截断到完整行：索引重置、返回重建后结果", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-edge-trunc-"));
    const store = new TranscriptStore(dataDir);
    const threadId = "sess-edge-trunc";
    const threadsDir = join(dataDir, "threads");
    const fp = join(threadsDir, `${threadIdToFileStem(threadId)}.ndjson`);
    await mkdir(threadsDir, { recursive: true });

    const mkLine = (sseId: string, turnId: string, delta: string): string =>
      JSON.stringify({
        kind: "runtime",
        sseId,
        event: { v: 1, type: "message.delta", threadId, turnId, delta },
      });
    const line1 = mkLine("1", "turn-a", "first");
    const line2 = mkLine("2", "turn-a", "second");

    await writeFile(fp, `${line1}\n${line2}\n`, "utf8");
    const first = await store.readTurnEvents(threadId, "turn-a");
    expect(first).toHaveLength(2);
    expect(store.turnIndexStats.rebuilds).toBe(1);

    // 外部截断：保留完整第一行（文件明显变短）
    await writeFile(fp, `${line1}\n`, "utf8");
    const second = await store.readTurnEvents(threadId, "turn-a");
    expect(second.map((r) => (r.event as { delta: string }).delta)).toEqual(["first"]);
    expect(store.turnIndexStats.rebuilds).toBe(2);
  });

  // 已知问题（QA 探测 2026-12-03，已上报待 Engineer 修复）：
  // 残缺末行（如 append 写一半崩溃 / 外部截断到行中间）时，readTurnEvents 对
  // 索引命中行 JSON.parse 抛 SyntaxError；readTurnEventsSafe 降级 readAll 后
  // readAll 同样对残缺行抛错，兜底链失效。验收口径「外部截断后不崩溃」未满足。
  // 修复（行级容错跳过残缺行）落地后请启用本用例。
  it.skip("残缺末行（写一半崩溃）：readTurnEvents 不抛未捕获异常", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-edge-partial-"));
    const store = new TranscriptStore(dataDir);
    const threadId = "sess-edge-partial";
    const threadsDir = join(dataDir, "threads");
    const fp = join(threadsDir, `${threadIdToFileStem(threadId)}.ndjson`);
    await mkdir(threadsDir, { recursive: true });

    const line1 = JSON.stringify({
      kind: "runtime",
      sseId: "1",
      event: { v: 1, type: "message.delta", threadId, turnId: "turn-a", delta: "first" },
    });
    await writeFile(fp, `${line1}\n`, "utf8");
    await store.readTurnEvents(threadId, "turn-a");

    // 模拟崩溃式残缺末行：JSON 未闭合但含完整 turnId 字段（会被索引正则命中）
    const partial = `{"kind":"runtime","sseId":"2","event":{"v":1,"type":"message.delta","threadId":"${threadId}","turnId":"turn-a","del`;
    await writeFile(fp, `${line1}\n${partial}`, "utf8");

    const events = await store.readTurnEvents(threadId, "turn-a");
    // 修复后预期：残缺行被跳过，完整行正常返回
    expect(events.map((r) => (r.event as { delta: string }).delta)).toEqual(["first"]);
  });
});

/** 边界探测 3：dedupKeyOf 骨架缺失 / 非法 seq 不强造键。 */
describe("边界探测：dedupKeyOf 非法输入", () => {
  it("骨架字段缺失返回 undefined", () => {
    expect(dedupKeyOf("", "t1", "turn.completed", 1)).toBeUndefined();
    expect(dedupKeyOf("s1", "", "turn.completed", 1)).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "", 1)).toBeUndefined();
  });

  it("seq 非正整数（0 / 负数 / NaN / 非数字串）返回 undefined", () => {
    expect(dedupKeyOf("s1", "t1", "turn.completed", 0)).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "turn.completed", -3)).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "turn.completed", Number.NaN)).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "turn.completed", "abc")).toBeUndefined();
    expect(dedupKeyOf("s1", "t1", "turn.completed", "0")).toBeUndefined();
  });

  it("合法数字串 seq 正常造键（如 sseId 字符串直传）", () => {
    expect(dedupKeyOf("s1", "t1", "turn.completed", "7")).toBe("s1:t1:turn.completed:7");
  });
});
