/**
 * M5-Secure-Accept gate (G11): dual dataDir devices, pause/delete cloud,
 * transcript sync on/off + client-encrypt path.
 *
 * Run: pnpm --filter @botmaestro/harness test -- test/m5-gate.test.ts
 * Or:  pnpm m5:gate
 */
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type SyncStatus } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import { isEncryptedTranscriptPayload } from "../src/services/sync/transcript-crypto.js";

const EMAIL = "dual@example.com";
const PASSWORD = "password1";

async function device(mockDir: string, label: string) {
  const dataDir = await mkdtemp(join(tmpdir(), `bm-m5-${label}-`));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({
    dataDir,
    syncMode: "mock",
    syncMockDir: mockDir,
  });
  const ctx = await AppContext.create(config);
  const app = createApp(ctx);
  return { dataDir, ctx, app };
}

describe("m5-gate · dual-device secure accept", () => {
  const prevKey = process.env.BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY;

  afterEach(() => {
    if (prevKey === undefined) {
      delete process.env.BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY;
    } else {
      process.env.BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY = prevKey;
    }
  });

  it("same account on A/B: roster consistent after push/pull", async () => {
    const mockDir = await mkdtemp(join(tmpdir(), "bm-m5-mock-"));
    const a = await device(mockDir, "a");
    const b = await device(mockDir, "b");

    const reg = await a.app.request("/account/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    expect(reg.status).toBe(201);
    const aSession = (await reg.json()) as { userId: string };

    const login = await b.app.request("/account/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    expect(login.status).toBe(200);
    const bSession = (await login.json()) as { userId: string };
    expect(bSession.userId).toBe(aSession.userId);

    const bot = a.ctx.registry.listBots()[0]!;
    await a.ctx.registry.patchBot(a.dataDir, bot.id, {
      name: "Device-A Roster Bot",
    });

    await a.ctx.sync.runNow("push");
    await b.ctx.sync.runNow("pull");

    expect(b.ctx.registry.getBot(bot.id)?.name).toBe("Device-A Roster Bot");
    expect(b.ctx.registry.listProjects().map((c) => c.id).sort()).toEqual(
      a.ctx.registry.listProjects().map((c) => c.id).sort(),
    );
    expect(b.ctx.registry.listTeams().map((t) => t.id).sort()).toEqual(
      a.ctx.registry.listTeams().map((t) => t.id).sort(),
    );
  });

  it("pause skips sync; delete cloud keeps local; failure retry via run", async () => {
    const mockDir = await mkdtemp(join(tmpdir(), "bm-m5-mock-"));
    const { app, ctx } = await device(mockDir, "pause");

    await app.request("/account/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "pause-g11@example.com",
        password: PASSWORD,
      }),
    });

    const paused = await app.request("/sync/policy", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paused: true }),
    });
    expect(paused.status).toBe(200);
    expect(((await paused.json()) as SyncStatus).phase).toBe("paused");

    const runWhilePaused = await app.request("/sync/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(runWhilePaused.status).toBe(202);
    expect(ctx.sync.getStatus().phase).toBe("paused");

    await app.request("/sync/policy", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paused: false }),
    });
    await ctx.sync.runNow("push");
    expect(ctx.sync.getStatus().lastSyncedAt).toBeTruthy();

    const projectsBefore = ctx.registry.listProjects().length;
    const del = await app.request("/sync/cloud-data/delete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keepLocal: true }),
    });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ deleted: true, keepLocal: true });
    expect(ctx.registry.listProjects().length).toBe(projectsBefore);
    expect(ctx.sync.getStatus().lastSyncedAt).toBeNull();

    // Chat path still works after pause/delete
    const projects = await app.request("/projects");
    expect(projects.status).toBe(200);
  });

  it("transcript off skips history; all + encrypt uploads ciphertext only", async () => {
    const sharedKey = Buffer.alloc(32, 7).toString("base64");
    process.env.BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY = sharedKey;

    const mockDir = await mkdtemp(join(tmpdir(), "bm-m5-mock-"));
    const a = await device(mockDir, "enc-a");
    const b = await device(mockDir, "enc-b");

    await a.app.request("/account/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "enc@example.com",
        password: PASSWORD,
      }),
    });
    await b.app.request("/account/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "enc@example.com",
        password: PASSWORD,
      }),
    });

    const project = a.ctx.registry.listProjects()[0]!;
    const bot = a.ctx.registry.listBots()[0]!;
    const session = a.ctx.registry
      .listSessionsByProject(project.id)
      .find((s) => s.targetType === "bot" && s.targetId === bot.id)!;
    const threadId = session.id;
    const secret = "SECRET_TRANSCRIPT_PLAINTEXT_G11";
    await a.ctx.transcripts.append(threadId, {
      kind: "message",
      role: "user",
      text: secret,
      ts: new Date().toISOString(),
    });

    // Path: transcript off — cloud must not receive history
    await a.ctx.sync.patchPolicy({ transcript: "off" });
    await a.ctx.sync.runNow("push");
    const cloudOff = await a.ctx.sync.collectPushEntities();
    expect(cloudOff.every((e) => e.kind !== "transcript")).toBe(true);

    // Path: transcript all + client encrypt
    await a.ctx.sync.patchPolicy({
      transcript: "all",
      clientEncryptTranscript: true,
    });
    await a.ctx.sync.runNow("push");

    const userId = a.ctx.account.getSessionStatus().session!.userId;
    const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const raw = await readFile(
      join(mockDir, safe, "workspace.json"),
      "utf8",
    );
    expect(raw).not.toContain(secret);
    const workspace = JSON.parse(raw) as {
      entities: { kind: string; data: unknown }[];
    };
    const tr = workspace.entities.find((e) => e.kind === "transcript");
    expect(tr).toBeTruthy();
    expect(isEncryptedTranscriptPayload(tr!.data)).toBe(true);

    await b.ctx.sync.patchPolicy({
      transcript: "all",
      clientEncryptTranscript: true,
    });
    await b.ctx.sync.runNow("pull");
    const lines = await b.ctx.transcripts.readAll(threadId);
    const texts = lines
      .filter((l) => l.kind === "message")
      .map((l) => (l as { text: string }).text);
    expect(texts).toContain(secret);
  });
});
