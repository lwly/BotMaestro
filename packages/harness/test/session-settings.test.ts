import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newSessionId, type SessionMeta } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { Registry } from "../src/domain/registry.js";
import {
  buildBotSessionTurnContext,
  buildMemberTurnContext,
  buildTeamSessionTurnContext,
} from "../src/domain/turn-context.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import { sanitizeSession } from "../src/services/sync/sanitize.js";

async function bootApp() {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-sess-set-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir });
  const ctx = await AppContext.create(config);
  return { app: createApp(ctx), ctx, dataDir };
}

/** 构造带 project/bot/team 的 Registry，供 turn-context 纯函数用例使用。 */
async function bootRegistry(): Promise<{ registry: Registry; dataDir: string }> {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-turnctx-"));
  const registry = new Registry();
  await registry.createProject(dataDir, {
    id: "pj-1",
    name: "项目",
    sharedPrompt: "项目共享指令",
    cwd: "/project/cwd",
  });
  await registry.createBot(dataDir, {
    id: "bot-1",
    name: "队长",
    engine: "codex",
    prompt: "Bot 提示",
    cwd: "/bot/cwd",
  });
  await registry.createBot(dataDir, {
    id: "bot-2",
    name: "成员",
    engine: "codex",
    prompt: "成员提示",
  });
  await registry.createTeam(dataDir, {
    id: "team-1",
    name: "小队",
    captainBotId: "bot-1",
    memberBotIds: ["bot-2"],
  });
  return { registry, dataDir };
}

function makeSession(overrides: Partial<SessionMeta> = {}): SessionMeta {
  return {
    id: newSessionId(),
    projectId: "pj-1",
    targetType: "bot",
    targetId: "bot-1",
    name: "测试会话",
    createdAt: "2026-01-01T00:00:00.000Z",
    pinned: false,
    archived: false,
    ...overrides,
  };
}

describe("session cwd 覆盖优先级（session.cwd 最高）", () => {
  it("session.cwd > project.cwd > bot.cwd > process.cwd()", async () => {
    const { registry, dataDir } = await bootRegistry();

    const withSessionCwd = makeSession({ cwd: "/session/cwd" });
    const ctx1 = buildBotSessionTurnContext(registry, withSessionCwd, "hi");
    expect(ctx1.cwd).toBe("/session/cwd");

    const noSessionCwd = makeSession();
    const ctx2 = buildBotSessionTurnContext(registry, noSessionCwd, "hi");
    expect(ctx2.cwd).toBe("/project/cwd");

    // 项目无 cwd → 回落 bot.cwd
    await registry.patchProject(dataDir, "pj-1", { cwd: undefined });
    const ctx3 = buildBotSessionTurnContext(registry, noSessionCwd, "hi");
    expect(ctx3.cwd).toBe("/bot/cwd");

    // 项目/Bot 均无 cwd → process.cwd()
    await registry.patchBot(dataDir, "bot-1", { cwd: null });
    const ctx4 = buildBotSessionTurnContext(registry, noSessionCwd, "hi");
    expect(ctx4.cwd).toBe(process.cwd());
  });

  it("小队会话：session.cwd 优先于 project/captain cwd", async () => {
    const { registry } = await bootRegistry();
    const team = registry.requireTeam("team-1");
    const session = makeSession({
      targetType: "team",
      targetId: "team-1",
      cwd: "/session/team-cwd",
      extraPrompt: "小队附加指令",
    });
    const ctx = buildTeamSessionTurnContext(registry, session, team, "hi");
    expect(ctx.cwd).toBe("/session/team-cwd");
    expect(ctx.system.endsWith("\n\n小队附加指令")).toBe(true);
  });

  it("成员/汇总子 turn 同样遵循 session.cwd 优先", async () => {
    const { registry } = await bootRegistry();
    const team = registry.requireTeam("team-1");
    const session = makeSession({
      targetType: "team",
      targetId: "team-1",
      cwd: "/session/member-cwd",
    });
    const memberCtx = buildMemberTurnContext(
      registry,
      session,
      team,
      "bot-2",
      "任务简报",
    );
    expect(memberCtx.cwd).toBe("/session/member-cwd");
  });
});

describe("session.extraPrompt 拼接进 system", () => {
  it("Bot 会话：bot.prompt + project.sharedPrompt + session.extraPrompt", async () => {
    const { registry } = await bootRegistry();
    const session = makeSession({ extraPrompt: "会话附加指令" });
    const ctx = buildBotSessionTurnContext(registry, session, "hi");
    expect(ctx.system).toBe("Bot 提示\n\n项目共享指令\n\n会话附加指令");
  });

  it("小队会话：extraPrompt 追加在末尾", async () => {
    const { registry } = await bootRegistry();
    const team = registry.requireTeam("team-1");
    const session = makeSession({
      targetType: "team",
      targetId: "team-1",
      extraPrompt: "小队附加指令",
    });
    const ctx = buildTeamSessionTurnContext(registry, session, team, "hi");
    expect(ctx.system.endsWith("\n\n小队附加指令")).toBe(true);
  });

  it("无 extraPrompt 时不追加空段", async () => {
    const { registry } = await bootRegistry();
    const ctx = buildBotSessionTurnContext(registry, makeSession(), "hi");
    expect(ctx.system).toBe("Bot 提示\n\n项目共享指令");
  });
});

describe("会话 PATCH（HTTP 往返）", () => {
  it("pinned/archived 往返", async () => {
    const { app } = await bootApp();
    const created = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    const patched = await app.request(`/sessions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pinned: true, archived: true }),
    });
    expect(patched.status).toBe(200);
    const meta = (await patched.json()) as SessionMeta;
    expect(meta.pinned).toBe(true);
    expect(meta.archived).toBe(true);

    // 往返：再次 PATCH 恢复
    const restored = await app.request(`/sessions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pinned: false, archived: false }),
    });
    const restoredMeta = (await restored.json()) as SessionMeta;
    expect(restoredMeta.pinned).toBe(false);
    expect(restoredMeta.archived).toBe(false);
  });

  it("cwd/extraPrompt 设置与显式 null 清除", async () => {
    const { app } = await bootApp();
    const created = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    const { id } = (await created.json()) as { id: string };

    const patched = await app.request(`/sessions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cwd: "/tmp/session-cwd",
        extraPrompt: "附加指令",
      }),
    });
    expect(patched.status).toBe(200);
    const meta = (await patched.json()) as SessionMeta;
    expect(meta.cwd).toBe("/tmp/session-cwd");
    expect(meta.extraPrompt).toBe("附加指令");

    // 显式 null → 清除（响应中不应再出现该字段）
    const cleared = await app.request(`/sessions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cwd: null, extraPrompt: null }),
    });
    expect(cleared.status).toBe(200);
    const clearedMeta = (await cleared.json()) as Record<string, unknown>;
    expect("cwd" in clearedMeta).toBe(false);
    expect("extraPrompt" in clearedMeta).toBe(false);
  });

  it("create 支持 cwd/extraPrompt", async () => {
    const { app } = await bootApp();
    const created = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetType: "bot",
        targetId: "eng",
        cwd: "/create/cwd",
        extraPrompt: "创建时附加",
      }),
    });
    expect(created.status).toBe(201);
    const meta = (await created.json()) as SessionMeta;
    expect(meta.cwd).toBe("/create/cwd");
    expect(meta.extraPrompt).toBe("创建时附加");
  });
});

describe("sync session DTO", () => {
  it("sanitizeSession 剥离 cwd、保留 extraPrompt 与 pinned/archived", () => {
    const session = makeSession({
      pinned: true,
      archived: false,
      cwd: "/absolute/local/path",
      extraPrompt: "附加",
    });
    const dto = sanitizeSession(session);
    expect("cwd" in dto ? dto.cwd : undefined).toBeUndefined();
    expect(dto.extraPrompt).toBe("附加");
    expect(dto.pinned).toBe(true);
    expect(dto.archived).toBe(false);
  });
});
