import type { RuntimeEvent } from "@botmaestro/protocol";
import type { TranscriptLine } from "./api.js";

export interface ChatItem {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  streaming?: boolean;
  memberBotId?: string;
  eventKind?: string;
  images?: { mime: string; base64: string }[];
}

export function finalizedTurnIdsFromLines(lines: TranscriptLine[]): Set<string> {
  const ids = new Set<string>();
  for (const line of lines) {
    if (line.kind !== "runtime") continue;
    const ev = line.event;
    if (ev.type === "turn.completed" || ev.type === "turn.failed") {
      ids.add(ev.turnId);
    }
  }
  return ids;
}

/** SSE `?since=` 重放时，已结束 turn 的增量/终态事件不应再进 UI。 */
export function shouldSkipReplayedRuntime(
  ev: RuntimeEvent,
  finalized: ReadonlySet<string>,
): boolean {
  if (!ev.turnId || !finalized.has(ev.turnId)) return false;
  return (
    ev.type === "message.delta" ||
    ev.type === "turn.started" ||
    ev.type === "turn.completed" ||
    ev.type === "turn.failed"
  );
}

export function linesToItems(lines: TranscriptLine[]): ChatItem[] {
  const items: ChatItem[] = [];
  const deltaByTurn = new Map<string, string>();
  const memberByTurn = new Map<string, string | undefined>();

  for (const line of lines) {
    if (line.kind === "message") {
      const role =
        line.role === "user" || line.role === "system" ? line.role : "assistant";
      items.push({
        id: `msg-${items.length}-${line.ts}`,
        role,
        text: line.text,
        images: line.images,
      });
      continue;
    }
    const ev = line.event;
    if (ev.type === "message.delta") {
      deltaByTurn.set(ev.turnId, (deltaByTurn.get(ev.turnId) ?? "") + ev.delta);
      if (ev.memberBotId) memberByTurn.set(ev.turnId, ev.memberBotId);
    }
    if (ev.type === "engine.unavailable") {
      items.push({
        id: `unavailable-${ev.turnId ?? ev.engine}-${items.length}`,
        role: "system",
        text: ev.reason,
        eventKind: ev.type,
      });
    }
    if (ev.type === "turn.completed" || ev.type === "turn.failed") {
      const text = deltaByTurn.get(ev.turnId) ?? "";
      if (text) {
        items.push({
          id: `turn-${ev.turnId}`,
          role: "assistant",
          text,
          memberBotId: memberByTurn.get(ev.turnId),
        });
        deltaByTurn.delete(ev.turnId);
        memberByTurn.delete(ev.turnId);
      } else if (ev.type === "turn.failed") {
        items.push({
          id: `turn-${ev.turnId}`,
          role: "assistant",
          text: ev.messageZh,
          memberBotId: memberByTurn.get(ev.turnId),
        });
        memberByTurn.delete(ev.turnId);
      }
    }
  }

  for (const [turnId, text] of deltaByTurn) {
    items.push({
      id: `turn-${turnId}`,
      role: "assistant",
      text,
      memberBotId: memberByTurn.get(turnId),
    });
  }

  return items;
}