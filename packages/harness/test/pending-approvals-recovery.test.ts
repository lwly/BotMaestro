import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import { PendingApprovalsStore } from "../src/persistence/pending-approvals-store.js";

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

async function boot(dataDir: string, approvalTimeoutMs: number) {
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir, approvalTimeoutMs });
  const ctx = await AppContext.create(config);
  return { ctx, app: createApp(ctx) };
}

/** 发送审批触发消息并等待 approval.required，返回 { threadId, approvalId }。 */
async function triggerApproval(
  app: ReturnType<typeof createApp>,
): Promise<{ threadId: string; approvalId: string }> {
  const sess = await app.request("/projects/work/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
  });
  const { id: threadId } = (await sess.json()) as { id: string };
  const post = await app.request(`/sessions/${threadId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "请执行审批测试" }),
  });
  expect(post.status).toBe(202);

  const found = await pollUntil(async () => {
    const hist = await app.request(`/transcripts/${threadId}`);
    const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
    return lines.some(
      (l) => l.kind === "runtime" && l.event?.type === "approval.required",
    );
  });
  expect(found).toBe(true);

  const hist = await app.request(`/transcripts/${threadId}`);
  const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
  const required = lines.find(
    (l) => l.kind === "runtime" && l.event?.type === "approval.required",
  );
  return { threadId, approvalId: required!.event!.approvalId! };
}

describe("审批 pending 持久化与重启恢复（M4-1 R5）", () => {
  it("落盘 → 模拟重启（新实例 load）→ resolve 成功且落盘行清除", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-appr-recover-"));
    const { ctx: ctx1, app: app1 } = await boot(dataDir, 60_000);
    const { threadId, approvalId } = await triggerApproval(app1);

    // 落盘行已存在
    const store = new PendingApprovalsStore(dataDir);
    expect((await store.listPending()).map((r) => r.approvalId)).toEqual([approvalId]);

    // 模拟重启：不裁决，关闭旧实例（dispose 清 timer，落盘行保留）
    await ctx1.shutdown();

    const { ctx: ctx2 } = await boot(dataDir, 60_000);

    // load() 已恢复：approval.recovered 事件写入 transcript，resolve 可用
    const lines = await ctx2.transcripts.readAll(threadId);
    expect(
      lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "approval.recovered" &&
          l.event?.approvalId === approvalId,
      ),
    ).toBe(true);

    await ctx2.broker.resolve(approvalId, "allow_once");

    const lines2 = await ctx2.transcripts.readAll(threadId);
    expect(
      lines2.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "approval.resolved" &&
          l.event?.approvalId === approvalId &&
          l.event?.decision === "allow_once",
      ),
    ).toBe(true);
    // 落盘行已折叠清除
    expect(await store.listPending()).toHaveLength(0);

    await ctx2.shutdown();
  });

  it("重启后超时 timer 仍生效（短 deadline）：到点自动拒绝并发布 turn.failed", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-appr-timeout-"));
    const { ctx: ctx1, app: app1 } = await boot(dataDir, 500);
    const { threadId, approvalId } = await triggerApproval(app1);
    await ctx1.shutdown();

    const { ctx: ctx2 } = await boot(dataDir, 500);
    // load() 按剩余时间重设 timer（≤500ms 到点超时拒绝）
    const timedOut = await pollUntil(async () => {
      const lines = await ctx2.transcripts.readAll(threadId);
      return lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "turn.failed" &&
          l.event?.code === "APPROVAL_TIMEOUT",
      );
    }, 5_000);
    expect(timedOut).toBe(true);

    const lines = await ctx2.transcripts.readAll(threadId);
    expect(
      lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "approval.resolved" &&
          l.event?.approvalId === approvalId &&
          l.event?.decision === "deny",
      ),
    ).toBe(true);
    expect(await new PendingApprovalsStore(dataDir).listPending()).toHaveLength(0);

    await ctx2.shutdown();
  }, 15_000);
});
