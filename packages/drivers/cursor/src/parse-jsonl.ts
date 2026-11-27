import type { RuntimeEvent } from "@botmaestro/protocol";

/** Cursor Agent `--output-format stream-json` 行（官方 headless 形状 + fixture）。 */
export interface CursorJsonlRow {
  type?: string;
  subtype?: string;
  model?: string;
  message?: {
    content?: Array<{ type?: string; text?: string }>;
  };
  tool_call?: Record<
    string,
    {
      args?: { path?: string; command?: string };
      result?: { success?: { totalLines?: number; linesCreated?: number } };
    }
  >;
  result?: string;
  duration_ms?: number;
  is_error?: boolean;
  error?: string;
  timestamp_ms?: number;
  model_call_id?: string;
}

export interface MapCursorStats {
  unhandledTypes: Record<string, number>;
}

function recordUnhandled(stats: MapCursorStats | undefined, type: string): void {
  if (!stats) return;
  stats.unhandledTypes[type] = (stats.unhandledTypes[type] ?? 0) + 1;
}

function textFromAssistant(row: CursorJsonlRow): string | undefined {
  const parts = row.message?.content;
  if (!parts?.length) return undefined;
  return parts
    .filter((p) => p.type === "text" && p.text)
    .map((p) => p.text!)
    .join("");
}

function summarizeToolCall(toolCall: CursorJsonlRow["tool_call"]): {
  toolName: string;
  summary: string;
  stepKey: string;
} | null {
  if (!toolCall) return null;
  for (const [key, value] of Object.entries(toolCall)) {
    const name = key.replace(/ToolCall$/, "") || key;
    const path = value?.args?.path;
    const command = value?.args?.command;
    const summary = path ?? command ?? key;
    return {
      toolName: name.charAt(0).toUpperCase() + name.slice(1),
      summary,
      stepKey: `cursor:${key}:${summary}`,
    };
  }
  return null;
}

export function mapCursorRowToRuntime(
  row: CursorJsonlRow,
  ctx: { threadId: string; turnId: string; botId: string },
  stats?: MapCursorStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "system":
      return [];
    case "assistant": {
      // 带 timestamp_ms 且无 model_call_id 的为流式 delta；整包 flush 也映射为 delta
      const text = textFromAssistant(row);
      if (!text) return [];
      return [{ ...base, type: "message.delta", delta: text }];
    }
    case "tool_call": {
      // 仅 started 发步骤事件；completed 行不带 args，无法可靠关联 stepKey，
      // 硬发会产生重复步骤。单步失败标红暂不支持（turn.failed 已覆盖错误场景）。
      if (row.subtype !== "started") return [];
      const info = summarizeToolCall(row.tool_call);
      if (!info) return [];
      const entry = Object.values(row.tool_call ?? {})[0];
      const input = entry?.args?.command ?? entry?.args?.path;
      return [
        {
          ...base,
          type: "tool.invoked",
          toolName: info.toolName,
          summary: info.summary,
          input: input ?? undefined,
          stepKey: info.stepKey,
        },
      ];
    }
    case "result": {
      if (row.is_error || row.subtype === "error" || row.error) {
        return [
          {
            ...base,
            type: "turn.failed",
            code: "CURSOR_ERROR",
            messageZh: row.error ?? row.result ?? "Cursor Agent turn 失败",
          },
        ];
      }
      return [{ ...base, type: "turn.completed" }];
    }
    default:
      recordUnhandled(stats, type || "(missing)");
      return [];
  }
}

export function mapCursorJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string; botId: string },
  stats?: MapCursorStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as CursorJsonlRow;
      out.push(...mapCursorRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
