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