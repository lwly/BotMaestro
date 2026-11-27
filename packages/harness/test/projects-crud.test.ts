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
  const dataDir = await mkdtemp(join(tmpdir(), "bm-pj-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const ctx = await AppContext.create(loadConfig({ dataDir }));
  return createApp(ctx);
}

async function createBot(app: Awaited<ReturnType<typeof bootApp>>, id: string, name: string) {
  const res = await app.request("/bots", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, name, engine: "codex" }),
  });
  expect(res.status).toBe(201);
}

async function createSession(
  app: Awaited<ReturnType<typeof bootApp>>,
  projectId: string,
  body: Record<string, unknown>,
) {
  return app.request(`/projects/${projectId}/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("projects / sessions API", () => {
  it("lists projects and their sessions", async () => {
    const app = await bootApp();
    const list = await app.request("/projects");
    const body = (await list.json()) as { projects: { id: string }[] };
    expect(body.projects.length).toBeGreaterThanOrEqual(2);

    const sessions = await app.request("/projects/work/sessions");
    const r = (await sessions.json()) as {
      projectId: string;
      sessions: { session: { targetType: string; targetId: string }; target: { id: string } }[];
    };
    expect(r.projectId).toBe("work");
    expect(r.sessions.length).toBeGreaterThanOrEqual(3);
    const targetIds = r.sessions.map((s) => s.target.id);
    expect(targetIds).toContain("eng");
    expect(targetIds).toContain("review");
    expect(targetIds).toContain("squad-dev");
    // 每个 session 都内联了 target
    for (const entry of r.sessions) {
      expect(entry.target).toBeDefined();
      expect(["bot", "team"]).toContain(entry.session.targetType);
    }
  });

  it("creates a project and a session for a global bot", async () => {
    const app = await bootApp();
    const created = await app.request("/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "pj-x", name: "电商后台" }),
    });
    expect(created.status).toBe(201);

    await createBot(app, "docs", "文档官");
    const sess = await createSession(app, "pj-x", {
      targetType: "bot",
      targetId: "docs",
    });
    expect(sess.status).toBe(201);
    const meta = (await sess.json()) as {
      id: string;
      projectId: string;
      targetType: string;
      name: string;
      pinned: boolean;
    };
    expect(meta.projectId).toBe("pj-x");
    expect(meta.id.startsWith("sess-")).toBe(true);
    expect(meta.id).not.toContain(":");
    // name 缺省取对象名
    expect(meta.name).toBe("文档官");

    const list = (await (
      await app.request("/projects/pj-x/sessions")
    ).json()) as { sessions: { session: { id: string } }[] };
    expect(list.sessions.some((s) => s.session.id === meta.id)).toBe(true);
  });

  it("rejects session with unknown target", async () => {
    const app = await bootApp();
    const res = await createSession(app, "work", {
      targetType: "bot",
      targetId: "no-such-bot",
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("NOT_FOUND");
  });

  it("patches session name (重命名) and deletes session with transcript", async () => {
    const app = await bootApp();
    const sess = await createSession(app, "work", {
      targetType: "bot",
      targetId: "eng",
    });
    const meta = (await sess.json()) as { id: string };

    const patched = await app.request(`/sessions/${meta.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "改 bug 会话" }),
    });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { name: string }).name).toBe("改 bug 会话");

    // transcript 先有内容再删
    const post = await app.request(`/sessions/${meta.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "temp" }),
    });
    expect(post.status).toBe(202);
    await new Promise((r) => setTimeout(r, 200));

    const del = await app.request(`/sessions/${meta.id}`, { method: "DELETE" });
    expect(del.status).toBe(200);
    const list = (await (
      await app.request("/projects/work/sessions")
    ).json()) as { sessions: { session: { id: string } }[] };
    expect(list.sessions.some((s) => s.session.id === meta.id)).toBe(false);
    // transcript 一并清空
    const hist = await app.request(`/transcripts/${meta.id}`);
    expect(((await hist.json()) as { lines: unknown[] }).lines).toHaveLength(0);
  });

  it("rejects deleting last project (LAST_PROJECT)", async () => {
    const app = await bootApp();
    const projects = (await (await app.request("/projects")).json()) as {
      projects: { id: string }[];
    };
    for (const p of projects.projects) {
      if (p.id !== "work") {
        await app.request(`/projects/${p.id}`, { method: "DELETE" });
      }
    }
    const del = await app.request("/projects/work", { method: "DELETE" });
    expect(del.status).toBe(400);
    const body = (await del.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("LAST_PROJECT");
  });

  it("deleting project cascades its sessions and transcripts", async () => {
    const app = await bootApp();
    const created = await app.request("/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "pj-cascade", name: "级联测试" }),
    });
    expect(created.status).toBe(201);
    const sess = await createSession(app, "pj-cascade", {
      targetType: "bot",
      targetId: "eng",
    });
    const meta = (await sess.json()) as { id: string };
    await app.request(`/sessions/${meta.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "cascade" }),
    });
    await new Promise((r) => setTimeout(r, 200));

    const del = await app.request("/projects/pj-cascade", { method: "DELETE" });
    expect(del.status).toBe(200);
    const hist = await app.request(`/transcripts/${meta.id}`);
    expect(((await hist.json()) as { lines: unknown[] }).lines).toHaveLength(0);
    expect((await app.request(`/sessions/${meta.id}`)).status).toBe(404);
  });

  it("impact + bot deletion cascade sessions", async () => {
    const app = await bootApp();
    await createBot(app, "docs", "文档官");
    const s1 = await createSession(app, "work", { targetType: "bot", targetId: "docs" });
    const s2 = await createSession(app, "personal", { targetType: "bot", targetId: "docs" });
    expect(s1.status).toBe(201);
    expect(s2.status).toBe(201);

    const impact = await app.request("/bots/docs/impact");
    expect(impact.status).toBe(200);
    const body = (await impact.json()) as { targetType: string; sessionCount: number };
    expect(body.targetType).toBe("bot");
    expect(body.sessionCount).toBe(2);

    const del = await app.request("/bots/docs", { method: "DELETE" });
    expect(del.status).toBe(200);
    const meta1 = (await s1.json()) as { id: string };
    const meta2 = (await s2.json()) as { id: string };
    expect((await app.request(`/sessions/${meta1.id}`)).status).toBe(404);
    expect((await app.request(`/sessions/${meta2.id}`)).status).toBe(404);
  });

  it("team impact counts team sessions", async () => {
    const app = await bootApp();
    const impact = await app.request("/teams/squad-dev/impact");
    expect(impact.status).toBe(200);
    const body = (await impact.json()) as { targetType: string; sessionCount: number };
    expect(body.targetType).toBe("team");
    // 种子数据 work 项目含一个 squad-dev 会话
    expect(body.sessionCount).toBeGreaterThanOrEqual(1);
  });

  it("same bot in same project supports multiple isolated sessions", async () => {
    const app = await bootApp();
    const a = await createSession(app, "work", {
      targetType: "bot",
      targetId: "eng",
      name: "会话 A",
    });
    const b = await createSession(app, "work", {
      targetType: "bot",
      targetId: "eng",
      name: "会话 B",
    });
    const ma = (await a.json()) as { id: string };
    const mb = (await b.json()) as { id: string };
    expect(ma.id).not.toBe(mb.id);
  });
});
