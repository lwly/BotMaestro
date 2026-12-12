import type { TurnContext } from "@botmaestro/driver-core";
import type { TranscriptStore } from "../persistence/transcript-store.js";

const DEFAULT_MAX_MESSAGES = 24;
const DEFAULT_MAX_CHARS = 12_000;

export interface HistoryLimits {
  maxMessages?: number;
  maxChars?: number;
  excludeMessageId?: string;
}

/** 从 transcript 抽取 user/assistant 轮次，供 Driver 注入上下文。 */
export async function buildTranscriptHistory(
  store: TranscriptStore,
  threadId: string,
  limits: HistoryLimits = {},
): Promise<TurnContext["history"]> {
  const maxMessages = limits.maxMessages ?? DEFAULT_MAX_MESSAGES;
  const maxChars = limits.maxChars ?? DEFAULT_MAX_CHARS;
  const lines = await store.readAll(threadId);
  const messages: Array<{ role: "user" | "assistant"; content: string }> = [];
  const deltaByTurn = new Map<string, string>();

  for (const line of lines) {
    if (line.kind === "message") {
      if (line.messageId && line.messageId === limits.excludeMessageId) continue;
      if (line.role === "user") {
        messages.push({ role: "user", content: line.text });
      } else if (line.role === "assistant") {
        messages.push({ role: "assistant", content: line.text });
      }
      continue;
    }
    const ev = line.event;
    if (ev.type === "message.delta") {
      deltaByTurn.set(ev.turnId, (deltaByTurn.get(ev.turnId) ?? "") + ev.delta);
    }
    if (ev.type === "turn.completed") {
      const text = deltaByTurn.get(ev.turnId)?.trim();
      deltaByTurn.delete(ev.turnId);
      if (text) messages.push({ role: "assistant", content: text });
    }
    if (ev.type === "turn.failed") {
      const text = deltaByTurn.get(ev.turnId)?.trim();
      deltaByTurn.delete(ev.turnId);
      const failText = text || ev.messageZh;
      if (failText) messages.push({ role: "assistant", content: failText });
    }
  }

  let slice = messages.slice(-maxMessages);
  while (slice.length > 0) {
    const total = slice.reduce((n, m) => n + m.content.length, 0);
    if (total <= maxChars) break;
    slice = slice.slice(1);
  }

  return slice.length > 0 ? slice : undefined;
}

export async function withTranscriptHistory(
  store: TranscriptStore,
  ctx: TurnContext,
  limits?: HistoryLimits,
): Promise<TurnContext> {
  const history = await buildTranscriptHistory(store, ctx.threadId, limits);
  if (!history?.length) return ctx;
  return { ...ctx, history };
}