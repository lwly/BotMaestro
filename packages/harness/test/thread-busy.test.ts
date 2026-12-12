import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
  event?: { type?: string; turnId?: string; approvalId?: string; position?: number };
};

async function pollUntil(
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

describe("THREAD_BUSY → 排队受理（M4-1 R7）", () => {
  it("returns 202 queued for same session while active, auto-starts after leader finishes", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-busy-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const ctx = await AppContext.create(loadConfig({ dataDir }));
    const app = createApp(ctx);

    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    expect(sess.status).toBe(201);
    const { id: sessionId } = (await sess.json()) as { id: string };

    // 队首轮次用审批触发：审批挂起期间回合稳定保持 active，不受并行测试负载影响
    const first = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请执行审批测试" }),
    });
    expect(first.status).toBe(202);
    const firstBody = (await first.json()) as { status?: string; turnId?: string };
    expect(firstBody.status).toBe("started");
    const firstTurnId = firstBody.turnId ?? "";

    const approvalLines = await pollUntil(
      app,
      sessionId,
      (lines) => lines.some((l) => l.kind === "runtime" && l.event?.type === "approval.required"),
    );
    const approvalId = approvalLines.find(
      (l) => l.kind === "runtime" && l.event?.type === "approval.required",
    )!.event!.approvalId!;

    const second = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "again" }),
    });
    // 不再 409 拒绝：受理入队，返回排队深度
    expect(second.status).toBe(202);
    const secondBody = (await second.json()) as {
      status?: string;
      queuePosition?: number;
      turnId?: string;
    };
    expect(secondBody.status).toBe("queued");
    expect(secondBody.queuePosition).toBe(1);
    expect(secondBody.turnId).toMatch(/^queued-/);

    // 裁决队首审批 → 队首轮次结束 → 自动出队启动队首
    const decide = await app.request(`/approvals/${approvalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow_once" }),
    });
    expect(decide.status).toBe(200);

    const lines = await pollUntil(
      app,
      sessionId,
      (ls) =>
        ls.filter((l) => l.kind === "runtime" && l.event?.type === "turn.started").length >= 2 &&
        ls.filter((l) => l.kind === "runtime" && l.event?.type === "turn.completed").length >= 2,
    );

    const started = lines
      .filter((l) => l.kind === "runtime" && l.event?.type === "turn.started")
      .map((l) => l.event!.turnId!);
    const secondTurnId = started.find((tid) => tid !== firstTurnId);
    expect(secondTurnId).toBeTruthy();
    expect(
      lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "turn.completed" &&
          l.event?.turnId === secondTurnId,
      ),
    ).toBe(true);
    // 受理事件已记录
    expect(
      lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "turn.queued" &&
          l.event?.position === 1,
      ),
    ).toBe(true);
    await ctx.shutdown();
  });

  it("parallel sessions on the same bot are independent (另一会话不受影响)", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-busy2-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const ctx = await AppContext.create(loadConfig({ dataDir }));
    const app = createApp(ctx);

    const mk = async () => {
      const res = await app.request("/projects/work/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
      });
      return ((await res.json()) as { id: string }).id;
    };
    const busySession = await mk();
    const otherSession = await mk();

    const first = await app.request(`/sessions/${busySession}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "占住线程" }),
    });
    expect(first.status).toBe(202);

    // 同一 Bot 的另一会话 threadId 不同，可并发进行 turn
    const other = await app.request(`/sessions/${otherSession}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "另一会话不受影响" }),
    });
    expect(other.status).toBe(202);
    await ctx.shutdown();
  });
});
