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

    await new Promise((r) => setTimeout(r, 800));

    const hist = await app.request(`/transcripts/${threadId}`);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; event?: { type?: string; memberBotId?: string } }[];
    };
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
    await new Promise((r) => setTimeout(r, 900));

    const hist = await app.request(`/transcripts/${threadId}`);
    const { lines } = (await hist.json()) as {
      lines: {
        kind: string;
        role?: string;
        text?: string;
        event?: { type?: string; memberBotId?: string };
      }[];
    };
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
    await new Promise((r) => setTimeout(r, 1200));

    const hist = await app.request(`/transcripts/${threadId}`);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; event?: { type?: string; turnId?: string; role?: string } }[];
    };
    const captainTurns = lines.filter(
      (l) =>
        l.kind === "runtime" &&
        l.event?.type === "turn.started" &&
        l.event?.role === "captain",
    );
    expect(captainTurns.length).toBeGreaterThanOrEqual(2);
  });
});
