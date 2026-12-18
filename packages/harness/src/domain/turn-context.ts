import { join } from "node:path";
import type { BotMeta, McpServer, SessionMeta, TeamMeta } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";
import type { CapabilitySnapshot } from "../persistence/capability-store.js";
import { loadSkillBodies, renderSkillPrompt } from "./skill-text.js";
import type { Registry } from "./registry.js";
import { AppError } from "../http/middleware/error-handler.js";

const TEAM_CAPTAIN_HINT = `你是小队队长。需要分派成员时，在回复末尾附加 \`\`\`botmaestro-assignments 代码块（JSON）。`;

/**
 * 按 session 构造 Turn 上下文（TECH §1.6）：
 *   cwd     = taskWorkspaceDir ?? session.cwd ?? project.cwd ?? bot.cwd ?? process.cwd()
 *             （M5-1 任务驱动执行：宿主会话关联任务且 workspace 存在时，cwd 优先取
 *              任务 worktree；setup 已同步写入 session.cwd 作持久化兜底）
 *   system  = bot.prompt + project.sharedPrompt + session.extraPrompt
 *   threadId = sessionId
 */
/** 输入框这一轮额外引入的技能 / MCP，与 Bot 上已勾选的合并。 */
export interface MessageCapabilities {
  skillIds?: string[];
  mcpServerIds?: string[];
}

export function buildBotSessionTurnContext(
  registry: Registry,
  session: SessionMeta,
  userMessage: string,
  caps?: CapabilitySnapshot,
  extra?: MessageCapabilities,
  /** M5-1：宿主会话任务的 workspace.dir（由 ChatService 按 taskHostOf 查出后注入）。 */
  taskWorkspaceDir?: string,
): TurnContext {
  const project = registry.getProject(session.projectId);
  if (!project) {
    throw new AppError("NOT_FOUND", `项目 ${session.projectId} 不存在`, 404);
  }
  const bot = registry.getBot(session.targetId);
  if (!bot) {
    throw new AppError("NOT_FOUND", `Bot ${session.targetId} 不存在`, 404);
  }
  const cwd = taskWorkspaceDir ?? session.cwd ?? project.cwd ?? bot.cwd ?? process.cwd();
  const baseSystem = [
    bot.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");
  const attached = attachBotCapabilities(bot, baseSystem, caps, extra);

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: bot.id,
    model: bot.model,
    system: attached.system,
    userMessage,
    cwd,
    ...attached.mcp,
  };
}

/**
 * 小队会话（用户入口 = 队长）：
 *   cwd     = session.cwd ?? project.cwd ?? captain.cwd ?? process.cwd()
 *   system  = TEAM_CAPTAIN_HINT + captain.prompt + project.sharedPrompt + session.extraPrompt
 *   threadId = sessionId
 */
export function buildTeamSessionTurnContext(
  registry: Registry,
  session: SessionMeta,
  team: TeamMeta,
  userMessage: string,
  caps?: CapabilitySnapshot,
  extra?: MessageCapabilities,
): TurnContext {
  const project = registry.getProject(session.projectId);
  if (!project) {
    throw new AppError("NOT_FOUND", `项目 ${session.projectId} 不存在`, 404);
  }
  const captain = registry.getBot(team.captainBotId);
  if (!captain) {
    throw new AppError("NOT_FOUND", `队长 Bot ${team.captainBotId} 不存在`, 404);
  }
  const cwd = session.cwd ?? project.cwd ?? captain.cwd ?? process.cwd();
  const baseSystem = [
    TEAM_CAPTAIN_HINT,
    captain.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");
  const attached = attachBotCapabilities(captain, baseSystem, caps, extra);

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: captain.id,
    teamId: team.id,
    role: "captain",
    model: captain.model,
    system: attached.system,
    userMessage,
    cwd,
    ...attached.mcp,
  };
}

export interface MemberTurnOutcome {
  memberBotId: string;
  text: string;
  failed: boolean;
  failureMessage?: string;
}

export function buildCaptainSummaryTurnContext(
  registry: Registry,
  session: SessionMeta,
  team: TeamMeta,
  outcomes: MemberTurnOutcome[],
  caps?: CapabilitySnapshot,
): TurnContext {
  const project = registry.getProject(session.projectId)!;
  const captain = registry.getBot(team.captainBotId)!;
  const cwd = session.cwd ?? project.cwd ?? captain.cwd ?? process.cwd();
  const lines = outcomes.map((o) =>
    o.failed
      ? `- ${o.memberBotId}：[失败] ${o.failureMessage ?? (o.text || "未知错误")}`
      : `- ${o.memberBotId}：${o.text || "（无正文）"}`,
  );
  const userMessage = `请根据以下成员回报，向用户写一段简短中文汇总：\n${lines.join("\n")}`;
  const baseSystem = [
    captain.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");
  const attached = attachBotCapabilities(captain, baseSystem, caps);

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: captain.id,
    teamId: team.id,
    role: "captain",
    model: captain.model,
    system: attached.system,
    userMessage,
    cwd,
    ...attached.mcp,
  };
}

/** 成员子 turn：成员与主会话共用 threadId（memberBotId 区分渲染），memberSubThreadId 仅作预留键。 */
export function buildMemberTurnContext(
  registry: Registry,
  session: SessionMeta,
  team: TeamMeta,
  memberBotId: string,
  brief: string,
  caps?: CapabilitySnapshot,
): TurnContext {
  const project = registry.getProject(session.projectId)!;
  const member = registry.getBot(memberBotId)!;
  const cwd = session.cwd ?? project.cwd ?? member.cwd ?? process.cwd();
  const baseSystem = [
    brief,
    member.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");
  const attached = attachBotCapabilities(member, baseSystem, caps);

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: memberBotId,
    teamId: team.id,
    role: "member",
    model: member.model,
    system: attached.system,
    userMessage: brief,
    cwd,
    ...attached.mcp,
  };
}

function unionIds(...groups: (readonly string[] | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const group of groups) {
    for (const id of group ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function attachBotCapabilities(
  bot: BotMeta,
  system: string,
  caps: CapabilitySnapshot | undefined,
  extra?: MessageCapabilities,
): { system: string; mcp: { mcpServers?: McpServer[] } } {
  if (!caps) return { system, mcp: {} };
  const wanted = new Set(unionIds(bot.skillIds, extra?.skillIds));
  const records = caps.skills.filter((skill) => wanted.has(skill.id));
  const block = renderSkillPrompt(loadSkillBodies(records));
  const mcpIds =
    bot.engine === "deepseek" ||
    bot.engine === "devin" ||
    bot.engine === "opencode" ||
    bot.engine === "kiro" ||
    bot.engine === "grok" ||
    bot.engine === "gemini"
      ? []
      : unionIds(bot.mcpServerIds, extra?.mcpServerIds);
  const mcpServers = mcpIds
    .map((id) => caps.mcpServers.find((server) => server.id === id))
    .filter((server): server is McpServer => Boolean(server));
  return {
    system: block ? [system, block].filter(Boolean).join("\n\n") : system,
    mcp: mcpServers.length > 0 ? { mcpServers } : {},
  };
}

/** CLI 驱动把本次 MCP 写到数据目录，不改用户自己的全局配置。 */
export function attachMcpConfigDir(ctx: TurnContext, dataDir: string): TurnContext {
  if (ctx.mcpServers?.length) {
    ctx.mcpConfigDir = join(dataDir, "runtime", "mcp-overlay");
  }
  return ctx;
}
