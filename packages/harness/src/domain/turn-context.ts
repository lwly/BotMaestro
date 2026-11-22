import { botThreadId, teamThreadId } from "@botmaestro/protocol";
import type { TeamMeta } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";
import type { Registry } from "./registry.js";
import { AppError } from "../http/middleware/error-handler.js";

const TEAM_CAPTAIN_HINT = `你是小队队长。需要分派成员时，在回复末尾附加 \`\`\`botmaestro-assignments 代码块（JSON）。`;

export function buildTurnContext(
  registry: Registry,
  channelId: string,
  botId: string,
  userMessage: string,
): TurnContext {
  const channel = registry.getChannel(channelId)!;
  const bot = registry.getBot(botId)!;
  const cwd = channel.cwd ?? bot.cwd ?? process.cwd();
  const system = [bot.prompt, channel.sharedPrompt].filter(Boolean).join("\n\n");

  return {
    threadId: botThreadId(channelId, botId),
    channelId,
    botId,
    system,
    userMessage,
    cwd,
  };
}

export function buildTeamTurnContext(
  registry: Registry,
  channelId: string,
  team: TeamMeta,
  userMessage: string,
): TurnContext {
  const channel = registry.getChannel(channelId);
  if (!channel) throw new AppError("NOT_FOUND", `频道 ${channelId} 不存在`, 404);
  const captain = registry.getBot(team.captainBotId);
  if (!captain) {
    throw new AppError("NOT_FOUND", `队长 Bot ${team.captainBotId} 不存在`, 404);
  }
  const cwd = channel.cwd ?? captain.cwd ?? process.cwd();
  const system = [
    TEAM_CAPTAIN_HINT,
    captain.prompt,
    channel.sharedPrompt,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    threadId: teamThreadId(channelId, team.id),
    channelId,
    botId: captain.id,
    teamId: team.id,
    role: "captain",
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
  channelId: string,
  team: TeamMeta,
  outcomes: MemberTurnOutcome[],
): TurnContext {
  const channel = registry.getChannel(channelId)!;
  const captain = registry.getBot(team.captainBotId)!;
  const cwd = channel.cwd ?? captain.cwd ?? process.cwd();
  const lines = outcomes.map((o) =>
    o.failed
      ? `- ${o.memberBotId}：[失败] ${o.failureMessage ?? (o.text || "未知错误")}`
      : `- ${o.memberBotId}：${o.text || "（无正文）"}`,
  );
  const userMessage = `请根据以下成员回报，向用户写一段简短中文汇总：\n${lines.join("\n")}`;
  const system = [captain.prompt, channel.sharedPrompt].filter(Boolean).join("\n\n");

  return {
    threadId: teamThreadId(channelId, team.id),
    channelId,
    botId: captain.id,
    teamId: team.id,
    role: "captain",
    system,
    userMessage,
    cwd,
  };
}

export function buildMemberTurnContext(
  registry: Registry,
  channelId: string,
  team: TeamMeta,
  memberBotId: string,
  brief: string,
): TurnContext {
  const channel = registry.getChannel(channelId)!;
  const member = registry.getBot(memberBotId)!;
  const cwd = channel.cwd ?? member.cwd ?? process.cwd();
  const system = [brief, member.prompt, channel.sharedPrompt]
    .filter(Boolean)
    .join("\n\n");

  return {
    threadId: teamThreadId(channelId, team.id),
    channelId,
    botId: memberBotId,
    teamId: team.id,
    role: "member",
    system,
    userMessage: brief,
    cwd,
  };
}