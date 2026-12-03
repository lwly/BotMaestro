import { mkdir, rm } from "node:fs/promises";
import type {
  BotMeta,
  BotPatch,
  Project,
  SessionMeta,
  SessionPatch,
  TeamMeta,
} from "@botmaestro/protocol";
import { SESSION_ID_RE } from "@botmaestro/protocol";
import { dataPath, readJsonFile, writeJsonAtomic } from "../persistence/json-store.js";
import { AppError } from "../http/middleware/error-handler.js";

export interface RemovedSessions {
  removedSessionIds: string[];
}

export class Registry {
  private projects: Project[] = [];
  private sessions: SessionMeta[] = [];
  private bots = new Map<string, BotMeta>();
  private teams = new Map<string, TeamMeta>();

  static async load(dataDir: string): Promise<Registry> {
    const reg = new Registry();
    reg.projects = await readJsonFile(dataPath(dataDir, "projects.json"), []);
    reg.sessions = await readJsonFile(dataPath(dataDir, "sessions.json"), []);

    // Bot/小队为全局资源：直接扫描磁盘目录加载
    const diskBots = await reg.loadAllEntityIds(dataDir, "bots");
    for (const botId of diskBots) {
      const bot = await readJsonFile<BotMeta | null>(
        dataPath(dataDir, "bots", botId, "meta.json"),
        null,
      );
      if (bot) reg.bots.set(botId, bot);
    }
    const diskTeams = await reg.loadAllEntityIds(dataDir, "teams");
    for (const teamId of diskTeams) {
      const team = await readJsonFile<TeamMeta | null>(
        dataPath(dataDir, "teams", teamId, "meta.json"),
        null,
      );
      if (team) reg.teams.set(teamId, team);
    }
    return reg;
  }

  private async loadAllEntityIds(
    dataDir: string,
    kind: "bots" | "teams",
  ): Promise<string[]> {
    const { readdir } = await import("node:fs/promises");
    const root = dataPath(dataDir, kind);
    try {
      const entries = await readdir(root, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  }

  // ── Project ─────────────────────────────────────────────────────────

  listProjects(): Project[] {
    return [...this.projects];
  }

  getProject(projectId: string): Project | undefined {
    return this.projects.find((p) => p.id === projectId);
  }

  requireProject(projectId: string): Project {
    const project = this.getProject(projectId);
    if (!project) {
      throw new AppError("NOT_FOUND", `项目 ${projectId} 不存在`, 404);
    }
    return project;
  }

  async createProject(dataDir: string, project: Project): Promise<Project> {
    if (this.getProject(project.id)) {
      throw new AppError("VALIDATION", `项目 ${project.id} 已存在`, 400);
    }
    this.projects.push(project);
    await this.persistProjects(dataDir);
    return project;
  }

  async patchProject(
    dataDir: string,
    projectId: string,
    patch: Partial<Omit<Project, "id">>,
  ): Promise<Project> {
    const project = this.requireProject(projectId);
    const next: Project = { ...project, ...patch, id: projectId };
    const idx = this.projects.findIndex((p) => p.id === projectId);
    this.projects[idx] = next;
    await this.persistProjects(dataDir);
    return next;
  }

  /** 删除项目（≥1 约束）并级联删除其下全部会话；返回被删除的会话 id 列表供调用方清理 transcript。 */
  async deleteProject(
    dataDir: string,
    projectId: string,
  ): Promise<RemovedSessions> {
    if (this.projects.length <= 1) {
      throw new AppError("LAST_PROJECT", "至少保留一个项目", 400);
    }
    const idx = this.projects.findIndex((p) => p.id === projectId);
    if (idx < 0) {
      throw new AppError("NOT_FOUND", `项目 ${projectId} 不存在`, 404);
    }
    const removedSessionIds = this.sessions
      .filter((s) => s.projectId === projectId)
      .map((s) => s.id);
    this.projects.splice(idx, 1);
    this.sessions = this.sessions.filter((s) => s.projectId !== projectId);
    await this.persistProjects(dataDir);
    await this.persistSessions(dataDir);
    return { removedSessionIds };
  }

  async persistProjects(dataDir: string): Promise<void> {
    await writeJsonAtomic(dataPath(dataDir, "projects.json"), this.projects);
  }

  // ── Session ─────────────────────────────────────────────────────────

  listSessions(): SessionMeta[] {
    return [...this.sessions];
  }

  listSessionsByProject(projectId: string): SessionMeta[] {
    return this.sessions.filter((s) => s.projectId === projectId);
  }

  getSession(sessionId: string): SessionMeta | undefined {
    return this.sessions.find((s) => s.id === sessionId);
  }

  requireSession(sessionId: string): SessionMeta {
    const session = this.getSession(sessionId);
    if (!session) {
      throw new AppError("NOT_FOUND", `会话 ${sessionId} 不存在`, 404);
    }
    return session;
  }

  /** 全局引用校验：按 targetType 校验 Bot 或小队存在（一会话一对象）。 */
  requireTarget(
    targetType: "bot" | "team",
    targetId: string,
  ): BotMeta | TeamMeta {
    if (targetType === "bot") return this.requireBot(targetId);
    return this.requireTeam(targetId);
  }

  /** 引用某全局对象（Bot/小队）的全部会话；级联删除与 impact 统计用。 */
  sessionsReferencingTarget(
    targetType: "bot" | "team",
    targetId: string,
  ): SessionMeta[] {
    return this.sessions.filter(
      (s) => s.targetType === targetType && s.targetId === targetId,
    );
  }

  async createSession(
    dataDir: string,
    meta: SessionMeta,
  ): Promise<SessionMeta> {
    if (meta.id.includes(":") || !SESSION_ID_RE.test(meta.id)) {
      throw new AppError(
        "VALIDATION",
        `非法 sessionId ${meta.id}（禁止包含 ":"）`,
        400,
      );
    }
    this.requireProject(meta.projectId);
    this.requireTarget(meta.targetType, meta.targetId);
    if (this.getSession(meta.id)) {
      throw new AppError("VALIDATION", `会话 ${meta.id} 已存在`, 400);
    }
    this.sessions.push(meta);
    await this.persistSessions(dataDir);
    return meta;
  }

  /**
   * PATCH 会话：cwd/extraPrompt/targetId/taskHostOf 显式 null 为「清除该字段」，
   * undefined 保持原值不动（对齐 patchBot 的 nullish 语义）。
   * M5-1：targetId 更换时校验新对话对象存在（一会话一对象）。
   */
  async patchSession(
    dataDir: string,
    sessionId: string,
    patch: SessionPatch,
  ): Promise<SessionMeta> {
    const session = this.requireSession(sessionId);
    // M5-1：targetId 不允许清除（null 无业务语义，防止产生无对话对象的坏会话）
    if (patch.targetId === null) {
      throw new AppError("VALIDATION", "targetId 不允许清除，只可更换为其它 Bot/小队", 400);
    }
    const next: SessionMeta = { ...session };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (value === null) {
        delete next[key as keyof SessionMeta];
      } else {
        (next as Record<string, unknown>)[key] = value;
      }
    }
    next.id = sessionId;
    if (next.targetId) {
      this.requireTarget(next.targetType, next.targetId);
    }
    const idx = this.sessions.findIndex((s) => s.id === sessionId);
    this.sessions[idx] = next;
    await this.persistSessions(dataDir);
    return next;
  }

  /** 删除会话（不删除 Bot/小队本身）；返回该会话 id 供调用方清理 transcript。 */
  async deleteSession(dataDir: string, sessionId: string): Promise<string> {
    this.requireSession(sessionId);
    this.sessions = this.sessions.filter((s) => s.id !== sessionId);
    await this.persistSessions(dataDir);
    return sessionId;
  }

  async persistSessions(dataDir: string): Promise<void> {
    await writeJsonAtomic(dataPath(dataDir, "sessions.json"), this.sessions);
  }

  // ── Bot（全局资源） ─────────────────────────────────────────────────

  listBots(): BotMeta[] {
    return [...this.bots.values()];
  }

  getBot(botId: string): BotMeta | undefined {
    return this.bots.get(botId);
  }

  requireBot(botId: string): BotMeta {
    const bot = this.getBot(botId);
    if (!bot) throw new AppError("NOT_FOUND", `Bot ${botId} 不存在`, 404);
    return bot;
  }

  botReferencedByTeam(botId: string): string | null {
    for (const team of this.teams.values()) {
      if (team.captainBotId === botId) return team.id;
      if (team.memberBotIds.includes(botId)) return team.id;
    }
    return null;
  }

  async saveBot(dataDir: string, bot: BotMeta): Promise<void> {
    await mkdir(dataPath(dataDir, "bots", bot.id), { recursive: true });
    await writeJsonAtomic(dataPath(dataDir, "bots", bot.id, "meta.json"), bot);
    this.bots.set(bot.id, bot);
  }

  async createBot(dataDir: string, bot: BotMeta): Promise<BotMeta> {
    if (this.bots.has(bot.id)) {
      throw new AppError("VALIDATION", `Bot ${bot.id} 已存在`, 400);
    }
    await this.saveBot(dataDir, bot);
    return bot;
  }

  async patchBot(
    dataDir: string,
    botId: string,
    patch: BotPatch,
  ): Promise<BotMeta> {
    const bot = this.requireBot(botId);
    // null 表示显式清除该字段；undefined 表示不修改。落盘的 BotMeta 不含 null。
    const next: BotMeta = { ...bot };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined) {
        delete next[key as keyof BotMeta];
      } else {
        (next as Record<string, unknown>)[key] = value;
      }
    }
    next.id = botId;
    await this.saveBot(dataDir, next);
    return next;
  }

  /**
   * 删除 Bot（OQ-N9）：小队引用校验保留（REFERENCED 409）；级联删除引用该 Bot
   * 的全部会话。返回被删除的会话 id 列表供调用方清理 transcript。
   */
  async deleteBot(dataDir: string, botId: string): Promise<RemovedSessions> {
    this.requireBot(botId);
    const teamRef = this.botReferencedByTeam(botId);
    if (teamRef) {
      const botName = this.bots.get(botId)?.name ?? botId;
      const teamName = this.teams.get(teamRef)?.name ?? teamRef;
      throw new AppError(
        "REFERENCED",
        `Bot「${botName}」被小队「${teamName}」引用，无法删除。请先编辑该小队移除此 Bot（或更换队长）`,
        409,
      );
    }
    const removedSessionIds = this.sessionsReferencingTarget("bot", botId).map(
      (s) => s.id,
    );
    this.sessions = this.sessions.filter(
      (s) => !(s.targetType === "bot" && s.targetId === botId),
    );
    await this.persistSessions(dataDir);
    this.bots.delete(botId);
    // 删除整个 Bot 数据目录（meta.json 等），不留空壳
    await rm(dataPath(dataDir, "bots", botId), {
      recursive: true,
      force: true,
    });
    return { removedSessionIds };
  }

  // ── Team（全局资源） ────────────────────────────────────────────────

  listTeams(): TeamMeta[] {
    return [...this.teams.values()];
  }

  getTeam(teamId: string): TeamMeta | undefined {
    return this.teams.get(teamId);
  }

  requireTeam(teamId: string): TeamMeta {
    const team = this.getTeam(teamId);
    if (!team) throw new AppError("NOT_FOUND", `小队 ${teamId} 不存在`, 404);
    return team;
  }

  async saveTeam(dataDir: string, team: TeamMeta): Promise<void> {
    this.requireBot(team.captainBotId);
    for (const id of team.memberBotIds) this.requireBot(id);
    await mkdir(dataPath(dataDir, "teams", team.id), { recursive: true });
    await writeJsonAtomic(dataPath(dataDir, "teams", team.id, "meta.json"), team);
    this.teams.set(team.id, team);
  }

  async createTeam(dataDir: string, team: TeamMeta): Promise<TeamMeta> {
    if (this.teams.has(team.id)) {
      throw new AppError("VALIDATION", `小队 ${team.id} 已存在`, 400);
    }
    await this.saveTeam(dataDir, team);
    return team;
  }

  async patchTeam(
    dataDir: string,
    teamId: string,
    patch: Partial<Omit<TeamMeta, "id">>,
  ): Promise<TeamMeta> {
    const team = this.requireTeam(teamId);
    const next: TeamMeta = { ...team, ...patch, id: teamId };
    await this.saveTeam(dataDir, next);
    return next;
  }

  /** 删除小队（OQ-N9）：级联删除引用该小队的全部会话。 */
  async deleteTeam(dataDir: string, teamId: string): Promise<RemovedSessions> {
    this.requireTeam(teamId);
    const removedSessionIds = this.sessionsReferencingTarget("team", teamId).map(
      (s) => s.id,
    );
    this.sessions = this.sessions.filter(
      (s) => !(s.targetType === "team" && s.targetId === teamId),
    );
    await this.persistSessions(dataDir);
    this.teams.delete(teamId);
    // 删除整个小队数据目录
    await rm(dataPath(dataDir, "teams", teamId), {
      recursive: true,
      force: true,
    });
    return { removedSessionIds };
  }
}
