import { mkdtemp, readFile } from "node:fs/promises";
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
  sanitizeProject,
  sanitizeSession,
} from "../src/services/sync/sanitize.js";
import type { CloudWorkspace } from "../src/services/sync/types.js";

const PASSWORD = "test-password-123";
const EMAIL = "sync@example.com";

interface Booted {
  app: ReturnType<typeof createApp>;
  ctx: AppContext;
  mockDir: string;
}

async function bootApp(): Promise<Booted> {
  const mockDir = await mkdtemp(join(tmpdir(), "bm-sync-mock-"));
  const dataDir = await mkdtemp(join(tmpdir(), "bm-sync-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir, syncMockDir: mockDir });
  const ctx = await AppContext.create(config);
  return { app: createApp(ctx), ctx, mockDir };
}

async function registerAndLogin(app: Booted["app"]): Promise<void> {
  const reg = await app.request("/account/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, displayName: "测试" }),
  });
  expect([200, 201, 409]).toContain(reg.status);
  const login = await app.request("/account/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  expect(login.status).toBe(200);
}

describe("sync flow (v0.6 DTO)", () => {
  it("logged-out status is logged_out; projects still work", async () => {
    const { app } = await bootApp();
    const status = (await (await app.request("/sync/status")).json()) as SyncStatus;
    expect(status.phase).toBe("logged_out");

    const projects = await app.request("/projects");
    expect(projects.status).toBe(200);
    const body = (await projects.json()) as { projects: unknown[] };
    expect(body.projects.length).toBeGreaterThan(0);
  });

  it("push writes project/session/bot/team entities; no forbidden keys", async () => {
    const { app, ctx, mockDir } = await bootApp();
    await registerAndLogin(app);

    // 本地造一个会话，验证 session 实体被推送
    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng", name: "推送测试" }),
    });
    expect(sess.status).toBe(201);

    await ctx.sync.runNow("push");
    expect(ctx.sync.getStatus().lastError).toBeNull();

    // 直接读取 mock 云端 workspace 文件校验实体 kind 与载荷
    const userId = ctx.account.getSessionStatus().session!.userId;
    const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const raw = await readFile(
      join(mockDir, safe, "workspace.json"),
      "utf8",
    );
    const cloud = JSON.parse(raw) as CloudWorkspace;
    const kinds = new Set(cloud.entities.map((e) => e.kind));
    expect(kinds.has("project")).toBe(true);
    expect(kinds.has("session")).toBe(true);
    expect(kinds.has("bot")).toBe(true);
    expect(kinds.has("team")).toBe(true);
    // 旧版 kind 不得再出现
    expect(kinds.has("channel")).toBe(false);
    expect(kinds.has("thread_index")).toBe(false);
    // F-SYNC-05：全量载荷无禁止上云字段
    assertNoForbiddenSyncPayload(cloud.entities);
    // project 实体剥离 cwd
    const projectEntity = cloud.entities.find((e) => e.kind === "project")!;
    expect("cwd" in (projectEntity.data as object)).toBe(false);
  });

  it("pull applies project/session entities from another device", async () => {
    const a = await bootApp();
    await registerAndLogin(a.app);
    await a.ctx.sync.runNow("push");

    // 设备 B：独立 dataDir，但共享同一 mock 云端目录
    const dataDirB = await mkdtemp(join(tmpdir(), "bm-sync-b-"));
    await ensureDataLayout(dataDirB);
    await ensureSeedData(dataDirB);
    const ctxB = await AppContext.create(
      loadConfig({ dataDir: dataDirB, syncMockDir: a.mockDir }),
    );
    await registerAndLogin(createApp(ctxB));
    await ctxB.sync.runNow("pull");
    expect(ctxB.sync.getStatus().lastError).toBeNull();

    // 项目与会话被拉齐（id 一致）
    const bProjectIds = ctxB.registry.listProjects().map((p) => p.id).sort();
    const aProjectIds = a.ctx.registry.listProjects().map((p) => p.id).sort();
    expect(bProjectIds).toEqual(aProjectIds);
    const aSessionIds = a.ctx.registry.listSessions().map((s) => s.id).sort();
    const bSessionIds = ctxB.registry.listSessions().map((s) => s.id).sort();
    expect(bSessionIds).toEqual(aSessionIds);
  });
});

describe("sanitize DTO locks (F-SYNC-05)", () => {
  it("sanitizeProject strips cwd; sanitizeSession keeps meta", () => {
    const project = sanitizeProject({
      id: "pj-1",
      name: "工作",
      sharedPrompt: "指令",
      cwd: "/absolute/local/path",
    });
    expect("cwd" in project ? project.cwd : undefined).toBeUndefined();
    expect(project.name).toBe("工作");
    expect(findForbiddenSyncKeys(project)).toEqual([]);

    const session = sanitizeSession({
      id: "sess-1",
      projectId: "pj-1",
      targetType: "bot",
      targetId: "eng",
      name: "工程助手",
      createdAt: "2026-01-01T00:00:00.000Z",
      pinned: true,
      archived: false,
    });
    expect(session.pinned).toBe(true);
    expect(findForbiddenSyncKeys(session)).toEqual([]);
  });

  it("forbidden key scanner flags cwd in nested payloads", () => {
    const payload = { projects: [{ id: "x", cwd: "/tmp" }] };
    expect(findForbiddenSyncKeys(payload).length).toBeGreaterThan(0);
    expect(() => assertNoForbiddenSyncPayload(payload)).toThrow();
  });
});
