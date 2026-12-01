import type { RuntimeEvent } from "@botmaestro/protocol";
import type { TranscriptLine } from "./api.js";

export interface ToolStep {
  /** 组内稳定 id：优先事件 stepKey，否则按序号生成。 */
  id: string;
  toolName: string;
  summary: string;
  /** 完整入参（未截断命令/路径），展开步骤时展示。 */
  input?: string;
  /** 执行输出（completed 更新事件携带）。 */
  output?: string;
  failed?: boolean;
  exitCode?: number;
}

export interface ChatItem {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  streaming?: boolean;
  memberBotId?: string;
  eventKind?: string;
  images?: { mime: string; base64: string }[];
  /** 本轮工具调用步骤（对话流「N 步」折叠块）。 */
  steps?: ToolStep[];
  /** 消息时间（ISO 字符串），对话流气泡底部展示 + 快捷复制用。 */
  ts?: string;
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
    ev.type === "tool.invoked" ||
    ev.type === "turn.started" ||
    ev.type === "turn.completed" ||
    ev.type === "turn.failed"
  );
}

/** tool.invoked 按 stepKey 归并：completed 更新事件合并进已有步骤。 */
export function upsertToolStep(
  steps: ToolStep[],
  ev: Extract<RuntimeEvent, { type: "tool.invoked" }>,
): ToolStep[] {
  const key = ev.stepKey;
  if (key) {
    const idx = steps.findIndex((s) => s.id === key);
    if (idx >= 0) {
      const copy = [...steps];
      const prev = copy[idx]!;
      copy[idx] = {
        ...prev,
        // completed 更新事件只补 input/output/failed/exitCode，保留原 toolName/summary
        toolName: prev.toolName === "tool" && ev.toolName !== "tool" ? ev.toolName : prev.toolName,
        input: ev.input ?? prev.input,
        output: ev.output ?? prev.output,
        failed: ev.failed ?? prev.failed,
        exitCode: ev.exitCode ?? prev.exitCode,
      };
      return copy;
    }
  }
  return [
    ...steps,
    {
      id: key ?? `step-${steps.length}`,
      toolName: ev.toolName,
      summary: ev.summary,
      input: ev.input,
      output: ev.output,
      failed: ev.failed,
      exitCode: ev.exitCode,
    },
  ];
}

export function linesToItems(lines: TranscriptLine[]): ChatItem[] {
  const items: ChatItem[] = [];
  const deltaByTurn = new Map<string, string>();
  const memberByTurn = new Map<string, string | undefined>();
  const stepsByTurn = new Map<string, ToolStep[]>();

  for (const line of lines) {
    if (line.kind === "message") {
      const role =
        line.role === "user" || line.role === "system" ? line.role : "assistant";
      items.push({
        id: `msg-${items.length}-${line.ts}`,
        role,
        text: line.text,
        images: line.images,
        ts: line.ts,
      });
      continue;
    }
    const ev = line.event;
    if (ev.type === "message.delta") {
      deltaByTurn.set(ev.turnId, (deltaByTurn.get(ev.turnId) ?? "") + ev.delta);
      if (ev.memberBotId) memberByTurn.set(ev.turnId, ev.memberBotId);
    }
    if (ev.type === "tool.invoked") {
      const steps = stepsByTurn.get(ev.turnId) ?? [];
      stepsByTurn.set(ev.turnId, upsertToolStep(steps, ev));
    }
    if (ev.type === "system.note") {
      items.push({
        id: `note-${ev.turnId}-${items.length}`,
        role: "system",
        text: ev.text,
        eventKind: ev.type,
        ts: ev.ts,
      });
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
      const steps = stepsByTurn.get(ev.turnId);
      const memberBotId = memberByTurn.get(ev.turnId);
      if (text) {
        items.push({
          id: `turn-${ev.turnId}`,
          role: "assistant",
          text,
          memberBotId,
          ts: ev.ts,
          ...(steps && steps.length > 0 ? { steps } : {}),
        });
        deltaByTurn.delete(ev.turnId);
        memberByTurn.delete(ev.turnId);
        stepsByTurn.delete(ev.turnId);
      } else if (ev.type === "turn.failed") {
        items.push({
          id: `turn-${ev.turnId}`,
          role: "assistant",
          text: ev.messageZh,
          memberBotId,
          ts: ev.ts,
          ...(steps && steps.length > 0 ? { steps } : {}),
        });
        memberByTurn.delete(ev.turnId);
        stepsByTurn.delete(ev.turnId);
      }
    }
  }

  for (const [turnId, text] of deltaByTurn) {
    const steps = stepsByTurn.get(turnId);
    items.push({
      id: `turn-${turnId}`,
      role: "assistant",
      text,
      memberBotId: memberByTurn.get(turnId),
      ...(steps && steps.length > 0 ? { steps } : {}),
    });
  }

  return items;
}