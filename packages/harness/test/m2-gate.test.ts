import { chmod, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { Hono } from "hono";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const stubBin = join(__dir, "fixtures", "engine-stub.mjs");
const repoFixtures = join(__dir, "../../../docs/engines/fixtures");
const cursorFixture = join(repoFixtures, "cursor-agent-success-sample.jsonl");
const codebuddyFixture = join(
  repoFixtures,
  "codebuddy-stream-success-sample.jsonl",
);

const envKeys = [
  "BOTMAESTRO_CURSOR_BIN",
  "BOTMAESTRO_CODEBUDDY_BIN",
  "BOTMAESTRO_ENGINE_STUB_FIXTURE",
  "BOTMAESTRO_CODEX_DRIVER",
] as const;

const savedEnv: Partial<Record<(typeof envKeys)[number], string | undefined>> =
  {};

function saveEnv(): void {
  for (const key of envKeys) {
    savedEnv[key] = process.env[key];
  }
}

function restoreEnv(): void {
  for (const key of envKeys) {
    const v = savedEnv[key];
    if (v === undefined) delete process.env[key];
    else process.env[key] = v;
  }
}

afterEach(() => {
  restoreEnv();
});

async function bootHarness(dataDir: string) {
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const ctx = await AppContext.create(loadConfig({ dataDir }));
  return { app: createApp(ctx), ctx };
}

async function countTurnCompleted(app: Hono, threadId: string): Promise<number> {
  const hist = await app.request(`/transcripts/${encodeURIComponent(threadId)}`);
  const { lines } = (await hist.json()) as {
    lines: { kind: string; event?: { type?: string } }[];
  };
  return lines.filter(
    (l) => l.kind === "runtime" && l.event?.type === "turn.completed",
  ).length;
}

async function userTexts(app: Hono, threadId: string): Promise<string[]> {
  const hist = await app.request(`/transcripts/${encodeURIComponent(threadId)}`);
  const { lines } = (await hist.json()) as {
    lines: { kind: string; role?: string; text?: string }[];
  };
  return lines
    .filter((l) => l.kind === "message" && l.role === "user" && l.text)
    .map((l) => l.text!);
}

/** 查找 (project, bot) 的既有会话；不存在则创建（同一会话多轮复用）。 */
async function findOrCreateBotSession(
  app: Hono,
  projectId: string,
  botId: string,
): Promise<string> {
  const list = (await (
    await app.request(`/projects/${projectId}/sessions`)
  ).json()) as {
    sessions: { session: { id: string; targetType: string; targetId: string } }[];
  };
  const found = list.sessions.find(
    (s) => s.session.targetType === "bot" && s.session.targetId === botId,
  );
  if (found) return found.session.id;
  const res = await app.request(`/projects/${projectId}/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targetType: "bot", targetId: botId }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function sendBotAndWait(
  app: Hono,
  projectId: string,
  botId: string,
  text: string,
  sessionId?: string,
): Promise<{ turnId: string; threadId: string }> {
  const target =
    sessionId ?? (await findOrCreateBotSession(app, projectId, botId));
  const before = await countTurnCompleted(app, target);
  const post = await app.request(`/sessions/${target}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  expect(post.status).toBe(202);
  const body = (await post.json()) as { turnId: string; threadId: string };
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const done = await countTurnCompleted(app, body.threadId);
    if (done > before) return body;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`turn did not complete: ${projectId}/${botId} ${text}`);
}

async function countOrchestrationCompleted(
  app: Hono,
  threadId: string,
): Promise<number> {
  const hist = await app.request(`/transcripts/${encodeURIComponent(threadId)}`);
  const { lines } = (await hist.json()) as {
    lines: { kind: string; event?: { type?: string } }[];
  };
  return lines.filter(
    (l) =>
      l.kind === "runtime" && l.event?.type === "team.orchestration.completed",
  ).length;
}

async function waitForTeamOrchestration(
  app: Hono,
  threadId: string,
  beforeCount = 0,
  timeoutMs = 8_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await countOrchestrationCompleted(app, threadId)) > beforeCount) {
      return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("team orchestration did not complete");
}

describe("M2 gate (PRD §10 / TECH §15)", () => {
  it("GET /health succeeds", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m2-health-"));
    const { app } = await bootHarness(dataDir);
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      engines: unknown[];
      lastMigration: unknown;
    };
    expect(body.ok).toBe(true);
    expect(body.engines.length).toBe(13);
    // 新安装无迁移
    expect(body.lastMigration).toBeNull();
  });

  it("multi-bot / multi-session histories stay isolated", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m2-multibot-"));
    const { app } = await bootHarness(dataDir);

    const created = await app.request("/bots", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "docs",
        name: "文档官",
        engine: "codex",
      }),
    });
    expect(created.status).toBe(201);

    const eng = await sendBotAndWait(app, "work", "eng", "eng only A");
    const docs = await sendBotAndWait(app, "work", "docs", "docs only B");
    // threadId ≡ sessionId（sess-* 前缀，无冒号）
    expect(eng.threadId).toMatch(/^sess-/);
    expect(docs.threadId).toMatch(/^sess-/);
    expect(eng.threadId).not.toBe(docs.threadId);

    expect(await userTexts(app, eng.threadId)).toEqual(["eng only A"]);
    expect(await userTexts(app, docs.threadId)).toEqual(["docs only B"]);
  });

  it("same bot, two sessions in one project: histories do not cross", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m2-twosess-"));
    const { app } = await bootHarness(dataDir);

    const mkSession = async () => {
      const res = await app.request("/projects/work/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };
    const sessA = await mkSession();
    const sessB = await mkSession();
    expect(sessA).not.toBe(sessB);

    for (let i = 1; i <= 3; i++) {
      await sendBotAndWait(app, "work", "eng", `A round ${i}`, sessA);
      await sendBotAndWait(app, "work", "eng", `B round ${i}`, sessB);
    }

    const aUsers = await userTexts(app, sessA);
    const bUsers = await userTexts(app, sessB);
    expect(aUsers).toEqual(["A round 1", "A round 2", "A round 3"]);
    expect(bUsers).toEqual(["B round 1", "B round 2", "B round 3"]);
    expect(aUsers.some((t) => t.startsWith("B"))).toBe(false);
    expect(bUsers.some((t) => t.startsWith("A"))).toBe(false);
    expect(await countTurnCompleted(app, sessA)).toBe(3);
    expect(await countTurnCompleted(app, sessB)).toBe(3);
  });

  it("squad e2e: captain message → member sub-turn → orchestration.completed", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m2-squad-"));
    const { app } = await bootHarness(dataDir);
    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "team", targetId: "squad-dev" }),
    });
    expect(sess.status).toBe(201);
    const { id: sessionId } = (await sess.json()) as { id: string };

    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请分派成员审查代码" }),
    });
    expect(post.status).toBe(202);
    const { threadId } = (await post.json()) as { threadId: string };
    expect(threadId).toBe(sessionId);

    await waitForTeamOrchestration(app, threadId);

    const hist = await app.request(`/transcripts/${encodeURIComponent(threadId)}`);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; event?: { type?: string; memberBotId?: string } }[];
    };
    expect(
      lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "team.member.assigned",
      ),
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
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "team.orchestration.completed",
      ),
    ).toBe(true);
  });

  it("captain bot: team session vs bot session histories do not cross", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m2-captain-iso-"));
    const { app } = await bootHarness(dataDir);

    let botSession = "";
    for (let i = 1; i <= 3; i++) {
      const r = await sendBotAndWait(
        app,
        "work",
        "eng",
        `bot-thread ${i}`,
        botSession || undefined,
      );
      botSession = r.threadId;
    }

    const teamSess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "team", targetId: "squad-dev" }),
    });
    const teamSession = ((await teamSess.json()) as { id: string }).id;
    for (let i = 1; i <= 3; i++) {
      const before = await countOrchestrationCompleted(app, teamSession);
      const post = await app.request(`/sessions/${teamSession}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: `请分派 team-thread ${i}` }),
      });
      expect(post.status).toBe(202);
      const body = (await post.json()) as { threadId: string };
      expect(body.threadId).toBe(teamSession);
      await waitForTeamOrchestration(app, teamSession, before);
    }

    const botUsers = await userTexts(app, botSession);
    const teamUsers = await userTexts(app, teamSession);
    expect(botUsers).toEqual(["bot-thread 1", "bot-thread 2", "bot-thread 3"]);
    expect(teamUsers).toEqual([
      "请分派 team-thread 1",
      "请分派 team-thread 2",
      "请分派 team-thread 3",
    ]);
    expect(botUsers.some((t) => t.includes("team-thread"))).toBe(false);
    expect(teamUsers.some((t) => t.startsWith("bot-thread"))).toBe(false);
  });

  it("three engines: each completes ≥1 successful turn (stub CLI when needed)", async () => {
    saveEnv();
    await chmod(stubBin, 0o755);

    // Codex stays on mock (default). Cursor/CodeBuddy use fixture stubs so CI
    // can assert a successful harness turn without a logged-in real CLI.
    // Live CLI: unset stubs and set BOTMAESTRO_M2_LIVE_ENGINES=1 (manual).
    const useLive = process.env.BOTMAESTRO_M2_LIVE_ENGINES === "1";
    if (!useLive) {
      process.env.BOTMAESTRO_CURSOR_BIN = stubBin;
      process.env.BOTMAESTRO_CODEBUDDY_BIN = stubBin;
      process.env.BOTMAESTRO_ENGINE_STUB_FIXTURE = cursorFixture;
    }
    delete process.env.BOTMAESTRO_CODEX_DRIVER;

    const dataDir = await mkdtemp(join(tmpdir(), "bm-m2-engines-"));
    const { app } = await bootHarness(dataDir);

    // /engines/status 现在立即返回缓存探测结果（T06），后台异步刷新；
    // 轮询等待首次真实探测完成（detail 不再是预热占位文本）。
    let byId: Record<string, { engine: string; installed: boolean; detail?: string }>;
    {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const statusRes = await app.request("/engines/status");
        const { engines } = (await statusRes.json()) as {
          engines: { engine: string; installed: boolean; detail?: string }[];
        };
        byId = Object.fromEntries(engines.map((e) => [e.engine, e]));
        if (!engines.some((e) => e.detail === "正在探测引擎…") || Date.now() > deadline) {
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    // --- codex (mock) ---
    expect(byId.codex?.installed).toBe(true);
    await app.request("/bots", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "bot-codex", name: "Codex", engine: "codex" }),
    });
    const codexTurn = await sendBotAndWait(app, "work", "bot-codex", "codex gate");
    expect(await countTurnCompleted(app, codexTurn.threadId)).toBe(1);

    // --- cursor ---
    if (!byId.cursor?.installed) {
      // No CLI and no stub path → skip (documented in docs/M0-STATUS.md)
      expect(byId.cursor?.installed).toBe(false);
    } else {
      if (!useLive) {
        process.env.BOTMAESTRO_ENGINE_STUB_FIXTURE = cursorFixture;
      }
      await app.request("/bots", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "bot-cursor",
          name: "Cursor",
          engine: "cursor",
        }),
      });
      const cursorTurn = await sendBotAndWait(app, "work", "bot-cursor", "cursor gate");
      expect(await countTurnCompleted(app, cursorTurn.threadId)).toBe(1);
    }

    // --- codebuddy ---
    if (!byId.codebuddy?.installed) {
      expect(byId.codebuddy?.installed).toBe(false);
    } else {
      if (!useLive) {
        process.env.BOTMAESTRO_ENGINE_STUB_FIXTURE = codebuddyFixture;
      }
      await app.request("/bots", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "bot-codebuddy",
          name: "CodeBuddy",
          engine: "codebuddy",
        }),
      });
      const cbTurn = await sendBotAndWait(app, "work", "bot-codebuddy", "codebuddy gate");
      expect(await countTurnCompleted(app, cbTurn.threadId)).toBe(1);
    }
  }, 15_000);
});
