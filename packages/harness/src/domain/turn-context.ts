import type { SessionMeta, TeamMeta } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";
import type { Registry } from "./registry.js";
import { AppError } from "../http/middleware/error-handler.js";

const TEAM_CAPTAIN_HINT = `你是小队队长。需要分派成员时，在回复末尾附加 \`\`\`botmaestro-assignments 代码块（JSON）。`;

/**
 * 按 session 构造 Turn 上下文（TECH §1.6）：
 *   cwd     = session.cwd ?? project.cwd ?? bot.cwd ?? process.cwd()
 *   system  = bot.prompt + project.sharedPrompt + session.extraPrompt
 *   threadId = sessionId
 */
export function buildBotSessionTurnContext(
  registry: Registry,
  session: SessionMeta,
  userMessage: string,
): TurnContext {
  const project = registry.getProject(session.projectId);
  if (!project) {
    throw new AppError("NOT_FOUND", `项目 ${session.projectId} 不存在`, 404);
  }
  const bot = registry.getBot(session.targetId);
  if (!bot) {
    throw new AppError("NOT_FOUND", `Bot ${session.targetId} 不存在`, 404);
  }
  const cwd = session.cwd ?? project.cwd ?? bot.cwd ?? process.cwd();
  const system = [
    bot.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: bot.id,
    model: bot.model,
    system,
    userMessage,
    cwd,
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
  const system = [
    TEAM_CAPTAIN_HINT,
    captain.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: captain.id,
    teamId: team.id,
    role: "captain",
    model: captain.model,
    system,
    userMessage,
    cwd,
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
  const system = [
    captain.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: captain.id,
    teamId: team.id,
    role: "captain",
    model: captain.model,
    system,
    userMessage,
    cwd,
  };
}

/** 成员子 turn：成员与主会话共用 threadId（memberBotId 区分渲染），memberSubThreadId 仅作预留键。 */
export function buildMemberTurnContext(
  registry: Registry,
  session: SessionMeta,
  team: TeamMeta,
  memberBotId: string,
  brief: string,
): TurnContext {
  const project = registry.getProject(session.projectId)!;
  const member = registry.getBot(memberBotId)!;
  const cwd = session.cwd ?? project.cwd ?? member.cwd ?? process.cwd();
  const system = [
    brief,
    member.prompt,
    project.sharedPrompt,
    session.extraPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    threadId: session.id,
    projectId: session.projectId,
    botId: memberBotId,
    teamId: team.id,
    role: "member",
    model: member.model,
    system,
    userMessage: brief,
    cwd,
  };
}
