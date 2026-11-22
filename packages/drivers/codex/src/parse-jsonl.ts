import type { RuntimeEvent } from "@botmaestro/protocol";

export interface CodexJsonlRow {
  type?: string;
  message?: string;
  error?: { message?: string };
  item?: {
    type?: string;
    text?: string;
    message?: string;
    content?: string;
  };
  delta?: string;
}

export function mapCodexRowToRuntime(
  row: CodexJsonlRow,
  ctx: { threadId: string; turnId: string; botId: string },
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };

  switch (row.type) {
    case "turn.started":
      return [
        {
          ...base,
          type: "turn.started",
          botId: ctx.botId,
        },
      ];
    case "message.delta":
      if (!row.delta) return [];
      return [{ ...base, type: "message.delta", delta: row.delta }];
    case "item.completed": {
      const item = row.item;
      if (!item) return [];
      if (item.type === "error" && item.message) {
        return [
          {
            ...base,
            type: "message.delta",
            delta: `[Codex] ${item.message}\n`,
          },
        ];
      }
      const text = item.text ?? item.content ?? item.message;
      if (text) {
        return [{ ...base, type: "message.delta", delta: text }];
      }
      return [];
    }
    case "error": {
      const msg = row.message ?? "Codex 错误";
      return [
        {
          ...base,
          type: "turn.failed",
          code: "CODEX_ERROR",
          messageZh: msg,
        },
      ];
    }
    case "turn.failed": {
      const msg =
        row.error?.message ?? row.message ?? "Codex turn 失败";
      return [
        {
          ...base,
          type: "turn.failed",
          code: "CODEX_TURN_FAILED",
          messageZh: msg,
        },
      ];
    }
    case "turn.completed":
      return [{ ...base, type: "turn.completed" }];
    default:
      return [];
  }
}