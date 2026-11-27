import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

async function bootApp(dataDir: string) {
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir, approvalTimeoutMs: 60_000 });
  const ctx = await AppContext.create(config);
  return createApp(ctx);
}

async function createEngSession(app: Awaited<ReturnType<typeof bootApp>>) {
  const sess = await app.request("/projects/work/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
  });
  expect(sess.status).toBe(201);
  return ((await sess.json()) as { id: string }).id;
}

describe("settings + allow_dir", () => {
  it("GET/PATCH /settings", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-settings-"));
    const app = await bootApp(dataDir);
    const get = await app.request("/settings");
    expect(get.status).toBe(200);

    const patch = await app.request("/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: "light", globalCwd: "/tmp" }),
    });
    expect(patch.status).toBe(200);
    const body = (await patch.json()) as { settings: { theme: string } };
    expect(body.settings.theme).toBe("light");
  });

  it("engineApiKeys stay session-only (not written to settings.json)", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-secrets-"));
    const prev = process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEY;
    try {
      const app = await bootApp(dataDir);
      const patch = await app.request("/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          theme: "dark",
          engineApiKeys: { cursor: "sk-session-only" },
        }),
      });
      expect(patch.status).toBe(200);
      const body = (await patch.json()) as {
        settings: { engineSecrets?: { cursor?: boolean }; theme?: string };
      };
      expect(body.settings.engineSecrets?.cursor).toBe(true);
      expect(process.env.CURSOR_API_KEY).toBe("sk-session-only");

      const { readFile } = await import("node:fs/promises");
      const raw = await readFile(join(dataDir, "settings.json"), "utf8");
      expect(raw).not.toContain("sk-session-only");
      expect(raw).not.toContain("engineApiKeys");
      expect(JSON.parse(raw).theme).toBe("dark");

      const clear = await app.request("/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ engineApiKeys: { cursor: null } }),
      });
      expect(clear.status).toBe(200);
      expect(process.env.CURSOR_API_KEY).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.CURSOR_API_KEY;
      else process.env.CURSOR_API_KEY = prev;
    }
  });

  it("allow_dir then auto-approves same cwd prefix", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-allowdir-"));
    const app = await bootApp(dataDir);

    const sessionId = await createEngSession(app);
    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "目录审批测试" }),
    });
    const { threadId } = (await post.json()) as { threadId: string };
    await new Promise((r) => setTimeout(r, 80));

    const hist = await app.request(`/transcripts/${threadId}`);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; event?: { type?: string; approvalId?: string } }[];
    };
    const required = lines.find(
      (l) => l.kind === "runtime" && l.event?.type === "approval.required",
    );
    const approvalId = required?.event?.approvalId;
    expect(approvalId).toBeTruthy();

    const decide = await app.request(`/approvals/${approvalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow_dir" }),
    });
    expect(decide.status).toBe(200);

    await new Promise((r) => setTimeout(r, 400));

    const post2 = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "再来一次目录审批" }),
    });
    expect(post2.status).toBe(202);
    await new Promise((r) => setTimeout(r, 80));

    const hist2 = await app.request(`/transcripts/${threadId}`);
    const body2 = (await hist2.json()) as {
      lines: { kind: string; event?: { type?: string; decision?: string } }[];
    };
    const resolved = body2.lines.filter(
      (l) => l.kind === "runtime" && l.event?.type === "approval.resolved",
    );
    expect(resolved.length).toBeGreaterThanOrEqual(2);
    expect(
      body2.lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "turn.completed",
      ),
    ).toBe(true);
  });

  it("loads approval-rules.json for auto match", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-rules-"));
    await mkdir(dataDir, { recursive: true });
    await writeFile(
      join(dataDir, "approval-rules.json"),
      JSON.stringify({ pathPrefixes: [process.cwd()] }),
    );
    const app = await bootApp(dataDir);

    const sessionId = await createEngSession(app);
    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "目录审批 instant" }),
    });
    expect(post.status).toBe(202);
    await new Promise((r) => setTimeout(r, 200));

    const { threadId } = (await post.json()) as { threadId: string };
    const hist = await app.request(`/transcripts/${threadId}`);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; event?: { type?: string } }[];
    };
    expect(
      lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "approval.resolved",
      ),
    ).toBe(true);
    expect(
      lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "turn.completed",
      ),
    ).toBe(true);
  });
});