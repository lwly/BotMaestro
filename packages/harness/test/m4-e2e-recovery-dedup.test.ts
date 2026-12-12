import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dedupKeyOf } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import { PendingApprovalsStore } from "../src/persistence/pending-approvals-store.js";
import {
  SeenKeys,
  dedupeBySeenKeys,
  type RuntimeOutbound,
} from "../src/events/event-hub.js";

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
  sseId?: string;
  event?: { type?: string; turnId?: string; approvalId?: string; decision?: string; dedupKey?: string; position?: number };
};

async function boot(dataDir: string, approvalTimeoutMs: number) {
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir, approvalTimeoutMs });
  const ctx = await AppContext.create(config);
  return { ctx, app: createApp(ctx) };
}

/**
 * M4-1 + M4-2 端到端交叉验证（QA 回归）：
 * 审批触发 → 第二条消息排队（202 queued）→ 裁决后队首自动出队启动 →
 * 重启 AppContext → 审批 pending 恢复（approval.recovered）→ 可裁决且落盘折叠 →
 * 全程事件流 dedupKey 就位、重启后序号接续不重号、SeenKeys 对 实时+重放 双通道去重。
 */
describe("M4 端到端交叉验证：审批恢复 × 排队出队 × dedupKey", () => {
  it("审批→排队→裁决出队→重启恢复→ SeenKeys 去重全链路", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m4-e2e-"));
    const { ctx: ctx1, app: app1 } = await boot(dataDir, 60_000);

    // 实时通道收集（tap + SeenKeys 去重）
    const seen1 = new SeenKeys();
    const processed1: RuntimeOutbound[] = [];
    const unsubTap1 = ctx1.hub.tap(dedupeBySeenKeys(seen1, (ev) => processed1.push(ev)));

    const sess = await app1.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    const { id: threadId } = (await sess.json()) as { id: string };

    // ① 第一条消息触发审批
    const post1 = await app1.request(`/sessions/${threadId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请执行审批测试" }),
    });
    expect(post1.status).toBe(202);
    const body1 = (await post1.json()) as { status?: string; turnId?: string };
    expect(body1.status).toBe("started");

    let approvalId = "";
    let turn1Id = "";
    const found = await pollUntil(async () => {
      const hist = await app1.request(`/transcripts/${threadId}`);
      const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
      const required = lines.find(
        (l) => l.kind === "runtime" && l.event?.type === "approval.required",
      );
      if (required?.event?.approvalId) {
        approvalId = required.event.approvalId;
        turn1Id = required.event.turnId ?? "";
        return true;
      }
      return false;
    });
    expect(found).toBe(true);
    expect(approvalId).toBeTruthy();
    expect(turn1Id).toBeTruthy();

    // 审批 pending 已落盘
    const store = new PendingApprovalsStore(dataDir);
    expect((await store.listPending()).map((r) => r.approvalId)).toEqual([approvalId]);

    // ② 同会话第二条消息：排队受理（202 + queued + queuePosition）
    const post2 = await app1.request(`/sessions/${threadId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "第二条消息排队测试" }),
    });
    expect(post2.status).toBe(202);
    const body2 = (await post2.json()) as {
      status?: string;
      queuePosition?: number;
      turnId?: string;
    };
    expect(body2.status).toBe("queued");
    expect(body2.queuePosition).toBe(1);

    // turn.queued 事件落盘（排队占位 turnId 也可生成 dedupKey）
    const queuedSeen = await pollUntil(async () => {
      const hist = await app1.request(`/transcripts/${threadId}`);
      const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
      return lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "turn.queued",
      );
    });
    expect(queuedSeen).toBe(true);
    const queuedHist = await app1.request(`/transcripts/${threadId}`);
    const queuedLine = ((await queuedHist.json()) as { lines: RuntimeLine[] }).lines.find(
      (l) => l.kind === "runtime" && l.event?.type === "turn.queued",
    );
    expect(queuedLine?.event?.dedupKey).toBeDefined();

    // ③ 裁决 → turn1 completed → 队首自动出队启动
    const decide = await app1.request(`/approvals/${approvalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow_once" }),
    });
    expect(decide.status).toBe(200);

    const dequeued = await pollUntil(async () => {
      const active = ctx1.turns.getActive(threadId);
      return active !== null && active.turnId !== turn1Id;
    });
    expect(dequeued).toBe(true);
    const turn2Id = ctx1.turns.getActive(threadId)!.turnId;

    const turn2Done = await pollUntil(async () => {
      const hist = await app1.request(`/transcripts/${threadId}`);
      const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
      return lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "turn.completed" &&
          l.event?.turnId === turn2Id,
      );
    });
    expect(turn2Done).toBe(true);

    // 裁决后落盘 pending 行已折叠清除
    await pollUntil(async () => (await store.listPending()).length === 0);
    expect(await store.listPending()).toHaveLength(0);

    // ④ 第四阶段前置：再触发一次审批（重启恢复用）
    const post3 = await app1.request(`/sessions/${threadId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请执行审批测试（重启恢复）" }),
    });
    expect(post3.status).toBe(202);
    let approvalId2 = "";
    const found2 = await pollUntil(async () => {
      const hist = await app1.request(`/transcripts/${threadId}`);
      const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
      const required = lines.find(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "approval.required" &&
          l.event?.approvalId !== approvalId,
      );
      if (required?.event?.approvalId) {
        approvalId2 = required.event.approvalId;
        return true;
      }
      return false;
    });
    expect(found2).toBe(true);

    // ⑤ 模拟重启：dispose 清 timer、落盘行保留 → 新 AppContext load
    unsubTap1();
    await ctx1.shutdown();

    const { ctx: ctx2, app: app2 } = await boot(dataDir, 60_000);

    // approval.recovered 落 transcript，pending 重建
    const recovered = await pollUntil(async () => {
      const lines = await ctx2.transcripts.readAll(threadId);
      return lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "approval.recovered" &&
          l.event?.approvalId === approvalId2,
      );
    });
    expect(recovered).toBe(true);
    expect((await store.listPending()).map((r) => r.approvalId)).toEqual([approvalId2]);

    // ⑥ 重启后裁决可用
    const decide2 = await app2.request(`/approvals/${approvalId2}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow_once" }),
    });
    expect(decide2.status).toBe(200);
    const resolvedAfterRestart = await pollUntil(async () => {
      const lines = await ctx2.transcripts.readAll(threadId);
      return lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "approval.resolved" &&
          l.event?.approvalId === approvalId2 &&
          l.event?.decision === "allow_once",
      );
    });
    expect(resolvedAfterRestart).toBe(true);
    expect(await store.listPending()).toHaveLength(0);

    // ⑦ dedupKey 全链路就位 + 重启后 seq 接续不重号 + SeenKeys 去重
    const lines = await ctx2.transcripts.readAll(threadId);
    const runtime = lines.filter((l) => l.kind === "runtime") as Extract<
      RuntimeLine,
      { kind: "runtime" }
    >[];
    const keyed = runtime.filter((l) => l.event?.dedupKey !== undefined);
    // 所有带 turnId 的 runtime 事件均应携带 dedupKey
    for (const l of runtime) {
      if (l.event?.turnId) {
        expect(l.event.dedupKey).toBeDefined();
      }
    }
    expect(keyed.length).toBeGreaterThan(0);

    // 键稳定：dedupKey === dedupKeyOf(threadId, turnId, type, Number(sseId))
    for (const l of keyed) {
      expect(l.event!.dedupKey).toBe(
        dedupKeyOf(threadId, l.event!.turnId!, l.event!.type!, Number(l.sseId)),
      );
    }
    // 无重复键
    const keys = keyed.map((l) => l.event!.dedupKey!);
    expect(new Set(keys).size).toBe(keys.length);

    // 重放通道（readRuntimeSince 全量重放）经同一 SeenKeys 去重：带键事件零重复处理
    const replay = await ctx2.transcripts.readRuntimeSince(threadId, undefined);
    const seen2 = new SeenKeys();
    const processedReplay: RuntimeOutbound[] = [];
    const replaySub = dedupeBySeenKeys(seen2, (ev) => processedReplay.push(ev));
    for (const r of replay) replaySub({ ...r.event, sseId: r.sseId } as RuntimeOutbound);
    const replayKeyed = processedReplay.filter((ev) => ev.dedupKey !== undefined);
    expect(replayKeyed.length).toBe(keys.length);

    // 双通道去重：实时（ctx1 期间）+ 重放（重启后全量）经共享 SeenKeys 只计一次
    const shared = new SeenKeys();
    const sharedProcessed: RuntimeOutbound[] = [];
    const sharedSub = dedupeBySeenKeys(shared, (ev) => sharedProcessed.push(ev));
    for (const ev of processed1) sharedSub(ev);
    for (const r of replay) sharedSub({ ...r.event, sseId: r.sseId } as RuntimeOutbound);
    const sharedKeys = sharedProcessed
      .map((ev) => ev.dedupKey)
      .filter((k): k is string => k !== undefined);
    // 去重后带键事件数 == transcript 中唯一 dedupKey 总数（含 ctx1 期间实时事件）
    const allPersistedKeys = new Set(
      (lines.filter((l) => l.kind === "runtime") as Extract<RuntimeLine, { kind: "runtime" }>[])
        .map((l) => l.event?.dedupKey)
        .filter((k): k is string => k !== undefined),
    );
    expect(new Set(sharedKeys).size).toBe(allPersistedKeys.size);

    await ctx2.shutdown();
  }, 30_000);
});
