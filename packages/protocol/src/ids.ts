export type ProjectId = string;
export type SessionId = string;
export type BotId = string;
export type TeamId = string;
export type ThreadId = string;
export type TurnId = string;

/**
 * @deprecated v0.5 旧 threadId 形态（`${channelId}:${botId}`），仅供
 * `migrate-v06.ts` 计算旧 transcript 文件名；新代码直接使用 sessionId。
 */
export function botThreadId(channelId: string, botId: BotId): ThreadId {
  return `${channelId}:${botId}`;
}

/**
 * @deprecated v0.5 旧 threadId 形态（`team:${channelId}:${teamId}`），仅供
 * `migrate-v06.ts` 计算旧 transcript 文件名；新代码直接使用 sessionId。
 */
export function teamThreadId(channelId: string, teamId: TeamId): ThreadId {
  return `team:${channelId}:${teamId}`;
}

/** sessionId 生成规则：`sess-` 前缀 + 时间/随机段；禁止含 `:`（threadIdToFileStem 依赖）。 */
export const SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;

export function assertValidSessionId(id: string): void {
  if (!id || !SESSION_ID_RE.test(id) || id.includes(":")) {
    throw new Error(`非法 sessionId：${id}（禁止包含 ":"）`);
  }
}

export function newSessionId(): string {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 8);
  return `sess-${t}-${r}`;
}

/** 成员子 turn 预留键（TECH §5.1）；实际实现成员与主会话共用 threadId，此键仅作 Driver 会话恢复预留。 */
export function memberSubThreadId(sessionId: SessionId, memberBotId: BotId): ThreadId {
  return `${sessionId}:member:${memberBotId}`;
}

/** 磁盘文件名（无 `:`）：无冒号 id（如 sessionId）直透；旧 `:` id 折线为 `_`；保留 `:member:` 分支。 */
export function threadIdToFileStem(threadId: ThreadId): string {
  const memberMark = ":member:";
  const memberIdx = threadId.indexOf(memberMark);
  if (memberIdx > 0) {
    const base = threadId.slice(0, memberIdx).replaceAll(":", "_");
    const member = threadId.slice(memberIdx + memberMark.length);
    return `${base}_member_${member}`;
  }
  return threadId.replaceAll(":", "_");
}
