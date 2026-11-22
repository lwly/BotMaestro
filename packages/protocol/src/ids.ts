export type ChannelId = string;
export type BotId = string;
export type TeamId = string;
export type ThreadId = string;
export type TurnId = string;

export function botThreadId(channelId: ChannelId, botId: BotId): ThreadId {
  return `${channelId}:${botId}`;
}

export function teamThreadId(channelId: ChannelId, teamId: TeamId): ThreadId {
  return `team:${channelId}:${teamId}`;
}

export function memberTurnThreadId(
  channelId: ChannelId,
  teamId: TeamId,
  memberBotId: BotId,
): ThreadId {
  return `team:${channelId}:${teamId}:member:${memberBotId}`;
}

/** 磁盘文件名（无 `:`，对齐 PRD §4.3.5）。逻辑 threadId 仍为 `botThreadId` / `teamThreadId`。 */
export function threadIdToFileStem(threadId: ThreadId): string {
  if (threadId.startsWith("team:")) {
    const parts = threadId.split(":");
    if (parts.length >= 3) {
      const base = `team_${parts[1]}_${parts[2]}`;
      if (parts[3] === "member" && parts[4]) {
        return `${base}_member_${parts[4]}`;
      }
      return base;
    }
  }
  const colon = threadId.indexOf(":");
  if (colon > 0) {
    return `${threadId.slice(0, colon)}_${threadId.slice(colon + 1)}`;
  }
  return threadId.replaceAll(":", "_");
}