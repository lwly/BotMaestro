import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const T = 20_000;
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

type RuntimeLine = {
  kind: string;
  text?: string;
  role?: string;
  event?: { type?: string; turnId?: string; queuedId?: string; approvalId?: string };
};

async function pollLines(
  app: ReturnType<typeof createApp>,
  threadId: string,
  predicate: (lines: RuntimeLine[]) => boolean,
  timeoutMs = 8_000,
): Promise<RuntimeLine[]> {
  const start = Date.now();
  let lines: RuntimeLine[] = [];
  while (Date.now() - start < timeoutMs) {
    const hist = await app.request(`/transcripts/${threadId}`);
    lines = ((await hist.json()) as { lines: RuntimeLine[] }).lines;
    if (predicate(lines)) return lines;
    await sleep(40);
  }
  return lines;
}

async function boot(dataDir: string) {
  const ctx = await AppContext.create(loadConfig({ dataDir, approvalTimeoutMs: 60_000 }));
  return { ctx, app: createApp(ctx) };
}

async function setupDataDir(): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-qrec-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  return dataDir;
}

async function createSession(app: ReturnType<typeof createApp>): Promise<string> {
  const res = await app.request("/projects/work/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
  });
  return ((await res.json()) as { id: string }).id;
}

async function sendAndOccupy(
  app: ReturnType<typeof createApp>,
  sessionId: string,
): Promise<void> {
  const first = await app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "请执行审批测试" }),
  });
  expect(first.status).toBe(202);
  await pollLines(app, sessionId, (ls) =>
    ls.some((l) => l.kind === "runtime" && l.event?.type === "approval.required"),
  );
}

describe("排队持久化恢复（R7）", () => {
  it("harness 重启后排队消息自动重排并启动，turn.started 携带 queuedId 关联", async () => {
    const dataDir = await setupDataDir();
    const boot1 = await boot(dataDir);
    const sessionId = await createSession(boot1.app);
    await sendAndOccupy(boot1.app, sessionId);

    const second = await boot1.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "排队第二条" }),
    });
    expect(second.status).toBe(202);
    const secondBody = (await second.json()) as { status?: string; turnId?: string };
    expect(secondBody.status).toBe("queued");
    const queueId = secondBody.turnId ?? "";
    expect(queueId).toMatch(/^queued-/);

    // 受理即落盘：queue.jsonl 含 add 记录
    const logRaw = await readFile(join(dataDir, "queue.jsonl"), "utf8");
    expect(logRaw).toContain(`"op":"add"`);
    expect(logRaw).toContain(queueId);

    // 模拟 harness 重启：内存队列全丢，只有落盘记录
    await boot1.ctx.shutdown();

    const boot2 = await boot(dataDir);
    try {
      // 恢复后自动重排：审批占位的旧回合已随 shutdown 中断，
      // 恢复消息直接启动；turn.started 必须携带 queuedId 关联
      const lines = await pollLines(boot2.app, sessionId, (ls) => {
        const started = ls.find(
          (l) => l.kind === "runtime" && l.event?.type === "turn.started" && l.event?.queuedId === queueId,
        );
        return Boolean(started);
      });
      const started = lines.find(
        (l) => l.kind === "runtime" && l.event?.type === "turn.started" && l.event?.queuedId === queueId,
      );
      expect(started).toBeTruthy();
      const realTurnId = started!.event!.turnId!;
      expect(realTurnId).not.toBe(queueId);

      // 用户消息不重写：transcript 中「排队第二条」恰好一条
      const userLines = lines.filter(
        (l) => l.kind === "message" && l.role === "user" && l.text === "排队第二条",
      );
      expect(userLines.length).toBe(1);

      // 日志压实后不再有未终态 add（del 或 compact 生效）
      const rawAfter = await readFile(join(dataDir, "queue.jsonl"), "utf8").catch(() => "");
      if (rawAfter.includes(`"op":"add"`) && !rawAfter.includes(`"op":"del"`)) {
        // compact 重写后仍含 add 说明条目被重复受理——存活集合应为空
        throw new Error("queue.jsonl 未压实：仍存在未终态的 add 记录");
      }
    } finally {
      await boot2.ctx.shutdown();
    }
  }, T);

  it("已取消的排队消息重启后不恢复", async () => {
    const dataDir = await setupDataDir();
    const boot1 = await boot(dataDir);
    const sessionId = await createSession(boot1.app);
    await sendAndOccupy(boot1.app, sessionId);

    const second = await boot1.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "会被取消" }),
    });
    const { turnId: queueId } = (await second.json()) as { turnId?: string };
    expect(queueId).toMatch(/^queued-/);

    const cancel = await boot1.app.request(`/turns/${queueId}/interrupt`, { method: "POST" });
    expect(cancel.status).toBe(200);
    // 取消的 del 落盘后再重启
    await sleep(80);
    await boot1.ctx.shutdown();

    const boot2 = await boot(dataDir);
    try {
      await sleep(400);
      const hist = await boot2.app.request(`/transcripts/${sessionId}`);
      const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
      expect(
        lines.some(
          (l) => l.kind === "runtime" && l.event?.type === "turn.started" && l.event?.queuedId === queueId,
        ),
      ).toBe(false);
    } finally {
      await boot2.ctx.shutdown();
    }
  }, T);

  it("崩溃前已出队启动的消息不重复执行（transcript 判重）", async () => {
    // 模拟场景：turn.started 已携 queuedId 落盘，但 del 行因崩溃丢失。
    // 手工构造 op 日志（只有 add 没有 del），恢复应凭 transcript 判重丢弃。
    const dataDir = await setupDataDir();
    const boot1 = await boot(dataDir);
    const sessionId = await createSession(boot1.app);
    await sendAndOccupy(boot1.app, sessionId);

    const second = await boot1.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "判重目标" }),
    });
    const { turnId: queueId } = (await second.json()) as { turnId?: string };

    // 裁决审批 → 队首结束 → 排队消息出队启动
    const approvalLines = await pollLines(boot1.app, sessionId, (ls) =>
      ls.some((l) => l.kind === "runtime" && l.event?.type === "approval.required"),
    );
    const approvalId = approvalLines.find(
      (l) => l.kind === "runtime" && l.event?.type === "approval.required",
    )!.event!.approvalId!;
    await boot1.app.request(`/approvals/${approvalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow_once" }),
    });
    await pollLines(boot1.app, sessionId, (ls) =>
      ls.some(
        (l) => l.kind === "runtime" && l.event?.type === "turn.started" && l.event?.queuedId === queueId,
      ),
    );

    // 模拟崩溃丢失 del：重写日志为「只有 add」
    const { readFile: rf, writeFile: wf } = await import("node:fs/promises");
    const raw = await rf(join(dataDir, "queue.jsonl"), "utf8");
    const addLine = raw.split("\n").find((l) => l.includes(`"op":"add"`) && l.includes(queueId!));
    expect(addLine).toBeTruthy();
    await boot1.ctx.shutdown();
    await wf(join(dataDir, "queue.jsonl"), `${addLine}\n`, "utf8");

    const boot2 = await boot(dataDir);
    try {
      await sleep(400);
      const hist = await boot2.app.request(`/transcripts/${sessionId}`);
      const { lines } = (await hist.json()) as { lines: RuntimeLine[] };
      // 不得出现第二个携带该 queuedId 的 turn.started（判重生效，未重复执行）
      const linked = lines.filter(
        (l) => l.kind === "runtime" && l.event?.type === "turn.started" && l.event?.queuedId === queueId,
      );
      expect(linked.length).toBe(1);
      // compact 后日志为空（条目被丢弃）
      const rawAfter = await readFile(join(dataDir, "queue.jsonl"), "utf8").catch(() => "");
      expect(rawAfter).not.toContain(queueId!);
    } finally {
      await boot2.ctx.shutdown();
    }
  }, T);
});
