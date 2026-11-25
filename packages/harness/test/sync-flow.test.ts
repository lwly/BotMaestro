import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SyncStatus } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import {
  assertNoForbiddenSyncPayload,
  findForbiddenSyncKeys,
  sanitizeBot,
  sanitizeChannel,
} from "../src/services/sync/sanitize.js";

async function setup(mockDir: string) {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-sync-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir, syncMode: "mock", syncMockDir: mockDir });
  const ctx = await AppContext.create(config);
  const app = createApp(ctx);
  return { dataDir, ctx, app };
}

async function register(
  app: ReturnType<typeof createApp>,
  email: string,
): Promise<void> {
  const res = await app.request("/account/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: "password1",
      displayName: "Sync Tester",
    }),
  });
  expect(res.status).toBe(201);
}

describe("Sync Client metadata push/pull", () => {
  it("logged-out status is logged_out; channels still work (v1.0)", async () => {
    const mockDir = await mkdtemp(join(tmpdir(), "bm-sync-mock-"));
    const { app } = await setup(mockDir);

    const statusRes = await app.request("/sync/status");
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as SyncStatus;
    expect(status.phase).toBe("logged_out");
    expect(status.policy.transcript).toBe("off");
    expect(status.backend?.mode).toBe("mock");

    const run = await app.request("/sync/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ direction: "both" }),
    });
    expect(run.status).toBe(401);

    const channels = await app.request("/channels");
    expect(channels.status).toBe(200);
    const body = (await channels.json()) as { channels?: unknown[] } | unknown[];
    const list = Array.isArray(body) ? body : (body.channels ?? []);
    expect(list.length).toBeGreaterThan(0);
  });

  it("login → push meta → second dataDir pull merges; cwd/keys never uploaded", async () => {
    const mockDir = await mkdtemp(join(tmpdir(), "bm-sync-mock-"));
    const a = await setup(mockDir);
    const b = await setup(mockDir);

    await register(a.app, "sync-a@example.com");

    // Plant a local-only cwd + approval audit + engine path — must not sync.
    const bot = a.ctx.registry.listBots()[0]!;
    await a.ctx.registry.patchBot(a.dataDir, bot.id, {
      name: "Synced Bot Name",
      cwd: "/Users/secret/project",
    });
    await mkdir(join(a.dataDir, "approvals"), { recursive: true });
    await writeFile(
      join(a.dataDir, "approvals", "audit-secret.json"),
      JSON.stringify({ secret: true, cwd: "/leak" }),
      "utf8",
    );
    await writeFile(
      join(a.dataDir, "settings.json"),
      JSON.stringify({
        enginePaths: { cursor: "/usr/local/bin/agent" },
        theme: "dark",
      }),
      "utf8",
    );

    const entities = await a.ctx.sync.collectPushEntities();
    assertNoForbiddenSyncPayload(entities);
    expect(findForbiddenSyncKeys(entities)).toEqual([]);
    for (const e of entities) {
      if (e.kind === "bot" || e.kind === "channel") {
        expect(e.data).not.toHaveProperty("cwd");
      }
      expect(JSON.stringify(e)).not.toContain("audit-secret");
      expect(JSON.stringify(e)).not.toContain("/usr/local/bin/agent");
      expect(JSON.stringify(e)).not.toContain("/Users/secret/project");
    }

    const pushed = await a.ctx.sync.runNow("push");
    expect(pushed.phase).toBe("idle");
    expect(pushed.lastSyncedAt).toBeTruthy();

    // Mock Account is per-dataDir; copy A's cloud blob under B's userId
    // to simulate same-account sync across two dataDirs.
    await register(b.app, "sync-b@example.com");
    const aStatus = a.ctx.account.getSessionStatus();
    const bStatus = b.ctx.account.getSessionStatus();
    expect(aStatus.session?.userId).toBeTruthy();
    expect(bStatus.session?.userId).toBeTruthy();

    // Copy cloud blob from A user → B user so pull finds it (simulates same account).
    const aUser = aStatus.session!.userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const bUser = bStatus.session!.userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const cloudRaw = await readFile(
      join(mockDir, aUser, "workspace.json"),
      "utf8",
    );
    await mkdir(join(mockDir, bUser), { recursive: true });
    const rewritten = JSON.parse(cloudRaw) as {
      userId: string;
      entities: unknown[];
    };
    rewritten.userId = bStatus.session!.userId;
    await writeFile(
      join(mockDir, bUser, "workspace.json"),
      `${JSON.stringify(rewritten, null, 2)}\n`,
      "utf8",
    );

    const beforeName = b.ctx.registry.getBot(bot.id)?.name;
    expect(beforeName).not.toBe("Synced Bot Name");

    const pulled = await b.ctx.sync.runNow("pull");
    expect(pulled.phase).toBe("idle");
    expect(b.ctx.registry.getBot(bot.id)?.name).toBe("Synced Bot Name");
    // Local cwd on B must not be overwritten by stripped cloud payload.
    expect(b.ctx.registry.getBot(bot.id)?.cwd).toBeUndefined();

    // Approval audit still only on A
    const auditOnB = await readFile(
      join(b.dataDir, "approvals", "audit-secret.json"),
      "utf8",
    ).catch(() => null);
    expect(auditOnB).toBeNull();
  });

  it("paused policy skips sync; POST /sync/run is non-blocking 202", async () => {
    const mockDir = await mkdtemp(join(tmpdir(), "bm-sync-mock-"));
    const { app, ctx } = await setup(mockDir);
    await register(app, "pause@example.com");

    const patched = await app.request("/sync/policy", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paused: true }),
    });
    expect(patched.status).toBe(200);
    const status = (await patched.json()) as SyncStatus;
    expect(status.phase).toBe("paused");
    expect(status.policy.paused).toBe(true);

    const run = await app.request("/sync/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(run.status).toBe(202);
    const body = (await run.json()) as { accepted: true; phase: string };
    expect(body.accepted).toBe(true);
    expect(body.phase).toBe("paused");

    // Chat path unaffected
    const channels = await app.request("/channels");
    expect(channels.status).toBe(200);
    expect(ctx.sync.getStatus().phase).toBe("paused");
  });

  it("delete cloud data clears mock workspace", async () => {
    const mockDir = await mkdtemp(join(tmpdir(), "bm-sync-mock-"));
    const { app, ctx } = await setup(mockDir);
    await register(app, "del@example.com");
    await ctx.sync.runNow("push");

    const del = await app.request("/sync/cloud-data/delete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keepLocal: true }),
    });
    expect(del.status).toBe(200);
    const body = (await del.json()) as { deleted: true; keepLocal: boolean };
    expect(body).toEqual({ deleted: true, keepLocal: true });

    // Local channels remain
    expect(ctx.registry.listChannels().length).toBeGreaterThan(0);
  });
});

describe("sanitize F-SYNC-05", () => {
  it("strips cwd from channel/bot and flags forbidden keys", () => {
    const ch = sanitizeChannel({
      id: "work",
      name: "工作",
      cwd: "/tmp/secret",
      botIds: ["eng"],
      teamIds: [],
    });
    expect(ch).not.toHaveProperty("cwd");
    expect(ch.name).toBe("工作");

    const bot = sanitizeBot({
      id: "eng",
      name: "工程",
      engine: "codex",
      cwd: "/home/me/repo",
    });
    expect(bot).not.toHaveProperty("cwd");

    const hits = findForbiddenSyncKeys({
      enginePaths: { cursor: "/bin/agent" },
      nested: { accessToken: "x", approvals: [{ id: 1 }] },
    });
    expect(hits.some((h) => h.includes("enginePaths"))).toBe(true);
    expect(hits.some((h) => h.includes("accessToken"))).toBe(true);
    expect(hits.some((h) => h.includes("approvals"))).toBe(true);
  });
});
