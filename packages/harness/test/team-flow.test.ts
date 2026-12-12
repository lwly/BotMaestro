import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

async function bootApp() {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-teamflow-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const ctx = await AppContext.create(loadConfig({ dataDir }));
  return createApp(ctx);
}

async function createTeamSession(app: Awaited<ReturnType<typeof bootApp>>) {
  const sess = await app.request("/projects/work/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targetType: "team", targetId: "squad-dev" }),
  });
  expect(sess.status).toBe(201);
  return ((await sess.json()) as { id: string }).id;
}

type HistLine = {
  kind: string;
  role?: string;
  text?: string;
  event?: { type?: string; memberBotId?: string; turnId?: string; role?: string };
};

/**
 * 事件驱动等待（替代固定 sleep）：轮询 transcript 直到断言通过或超时。
 * 编排链路（队长→成员→汇总）是异步流水线，固定 sleep 在并行负载下时序敏感。
 */
async function waitForTranscript(
  app: Awaited<ReturnType<typeof bootApp>>,
  threadId: string,
  predicate: (lines: HistLine[]) => boolean,
  timeoutMs = 5_000,
): Promise<HistLine[]> {
  const deadline = Date.now() + timeoutMs;
  let lines: HistLine[] = [];
  while (Date.now() < deadline) {
    const hist = await app.request(`/transcripts/${threadId}`);
    expect(hist.status).toBe(200);
    lines = ((await hist.json()) as { lines: HistLine[] }).lines;
    if (predicate(lines)) return lines;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(
    `等待 transcript 断言超时（${timeoutMs}ms），最后快照 ${JSON.stringify(lines).slice(0, 2000)}`,
  );
}

describe("team orchestrator (mock)", () => {
  it("captain + one member + orchestration.completed", async () => {
    const app = await bootApp();
    const sessionId = await createTeamSession(app);
    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请分派成员审查代码" }),
    });
    expect(post.status).toBe(202);
    const { threadId } = (await post.json()) as { threadId: string };
    expect(threadId).toBe(sessionId);

    const lines = await waitForTranscript(
      app,
      threadId,
      (ls) => ls.some((l) => l.kind === "runtime" && l.event?.type === "team.orchestration.completed"),
    );
    expect(
      lines.some((l) => l.kind === "runtime" && l.event?.type === "team.member.assigned"),
    ).toBe(true);
    expect(
      lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "message.delta" &&
          l.event?.memberBotId === "review",
      ),
    ).toBe(true);
    expect(
      lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "team.orchestration.completed",
      ),
    ).toBe(true);
  });

  it("小队生成中的第二条用户消息排队，首轮编排结束后接续执行", async () => {
    const app = await bootApp();
    const sessionId = await createTeamSession(app);
    const first = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请分派成员审查代码" }),
    });
    expect(first.status).toBe(202);
    const firstBody = (await first.json()) as { status?: string };
    expect(firstBody.status).toBe("started");

    const second = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请分派成员做第二轮审查" }),
    });
    expect(second.status).toBe(202);
    const secondBody = (await second.json()) as {
      status?: string;
      queuePosition?: number;
      turnId?: string;
    };
    expect(secondBody.status).toBe("queued");
    expect(secondBody.queuePosition).toBe(1);
    expect(secondBody.turnId).toMatch(/^queued-/);

    const lines = await waitForTranscript(
      app,
      sessionId,
      (ls) =>
        ls.filter((l) => l.kind === "runtime" && l.event?.type === "team.orchestration.completed")
          .length >= 2,
      8_000,
    );
    expect(
      lines.filter((l) => l.kind === "runtime" && l.event?.type === "team.orchestration.completed"),
    ).toHaveLength(2);
    expect(
      lines.filter((l) => l.kind === "runtime" && l.event?.type === "team.member.assigned"),
    ).toHaveLength(2);
  });

  it("skips failed member with system note", async () => {
    const app = await bootApp();
    const sessionId = await createTeamSession(app);
    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请分派成员失败测试 member_fail" }),
    });
    expect(post.status).toBe(202);
    const { threadId } = (await post.json()) as { threadId: string };
    const lines = await waitForTranscript(
      app,
      threadId,
      (ls) =>
        ls.some((l) => l.kind === "message" && l.role === "system" && l.text?.includes("失败")) &&
        ls.some((l) => l.kind === "runtime" && l.event?.type === "team.orchestration.completed"),
    );
    expect(
      lines.some((l) => l.kind === "message" && l.role === "system" && l.text?.includes("失败")),
    ).toBe(true);
    expect(
      lines.some((l) => l.kind === "runtime" && l.event?.type === "team.orchestration.completed"),
    ).toBe(true);
  });

  it("runs captain summary turn when summarize is true", async () => {
    const app = await bootApp();
    const sessionId = await createTeamSession(app);
    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请分派并汇总 summarize" }),
    });
    expect(post.status).toBe(202);
    const { threadId } = (await post.json()) as { threadId: string };
    const lines = await waitForTranscript(
      app,
      threadId,
      (ls) =>
        ls.filter(
          (l) =>
            l.kind === "runtime" &&
            l.event?.type === "turn.started" &&
            l.event?.role === "captain",
        ).length >= 2,
    );
    const captainTurns = lines.filter(
      (l) =>
        l.kind === "runtime" &&
        l.event?.type === "turn.started" &&
        l.event?.role === "captain",
    );
    expect(captainTurns.length).toBeGreaterThanOrEqual(2);
  });
});
