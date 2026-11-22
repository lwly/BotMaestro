import type { RuntimeEvent } from "@botmaestro/protocol";

export interface CodexJsonlItem {
  id?: string;
  type?: string;
  item_type?: string;
  text?: string;
  message?: string;
  content?: string;
  command?: string;
  aggregated_output?: string;
  exit_code?: number | null;
  status?: string;
  server?: string;
  tool?: string;
  phase?: string;
  changes?: Array<{ path?: string; kind?: string }>;
}

export interface CodexJsonlRow {
  type?: string;
  message?: string;
  error?: { message?: string };
  delta?: string;
  item?: CodexJsonlItem;
}

export interface MapCodexStats {
  unhandledTypes: Record<string, number>;
}

function itemKind(item: CodexJsonlItem | undefined): string | undefined {
  if (!item) return undefined;
  return item.type ?? item.item_type;
}

function recordUnhandled(stats: MapCodexStats | undefined, type: string): void {
  if (!stats) return;
  stats.unhandledTypes[type] = (stats.unhandledTypes[type] ?? 0) + 1;
}

function toolFromCommand(command: string): { toolName: string; summary: string } {
  const trimmed = command.trim();
  return { toolName: "Bash", summary: trimmed.length > 120 ? `${trimmed.slice(0, 117)}...` : trimmed };
}

function mapItemStarted(
  item: CodexJsonlItem,
  base: { v: 1; threadId: string; turnId: string },
): RuntimeEvent[] {
  const kind = itemKind(item);
  if (kind === "command_execution" && item.command) {
    const { toolName, summary } = toolFromCommand(item.command);
    return [{ ...base, type: "tool.invoked", toolName, summary }];
  }
  if (kind === "mcp_tool_call" && item.server && item.tool) {
    return [
      {
        ...base,
        type: "tool.invoked",
        toolName: `${item.server}/${item.tool}`,
        summary: item.status ?? "in_progress",
      },
    ];
  }
  return [];
}

function mapItemCompleted(
  item: CodexJsonlItem,
  base: { v: 1; threadId: string; turnId: string },
): RuntimeEvent[] {
  const kind = itemKind(item);
  if (kind === "error" && item.message) {
    return [{ ...base, type: "message.delta", delta: `[Codex] ${item.message}\n` }];
  }
  if (kind === "agent_message" || kind === "assistant_message") {
    const text = item.text ?? item.content ?? item.message;
    if (!text) return [];
    return [{ ...base, type: "message.delta", delta: text }];
  }
  if (kind === "reasoning") {
    return [];
  }
  if (kind === "command_execution") {
    if (!item.aggregated_output?.trim()) return [];
    const out =
      item.aggregated_output.length > 2000
        ? `${item.aggregated_output.slice(0, 1997)}...`
        : item.aggregated_output;
    return [{ ...base, type: "message.delta", delta: `\n${out}` }];
  }
  if (kind === "file_change" && item.changes?.length) {
    const paths = item.changes.map((c) => c.path).filter(Boolean).join(", ");
    return [
      {
        ...base,
        type: "tool.invoked",
        toolName: "FileChange",
        summary: paths || "file change",
      },
    ];
  }
  if (kind === "mcp_tool_call" && item.server && item.tool) {
    return [
      {
        ...base,
        type: "tool.invoked",
        toolName: `${item.server}/${item.tool}`,
        summary: item.status ?? "completed",
      },
    ];
  }
  const text = item.text ?? item.content ?? item.message;
  if (text) {
    return [{ ...base, type: "message.delta", delta: text }];
  }
  return [];
}

export function mapCodexRowToRuntime(
  row: CodexJsonlRow,
  ctx: { threadId: string; turnId: string; botId: string },
  stats?: MapCodexStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "thread.started":
      return [];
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
    case "item.started":
      if (!row.item) return [];
      return mapItemStarted(row.item, base);
    case "item.updated":
      return [];
    case "item.completed":
      if (!row.item) return [];
      return mapItemCompleted(row.item, base);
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
      const msg = row.error?.message ?? row.message ?? "Codex turn 失败";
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
      recordUnhandled(stats, type || "(missing)");
      return [];
  }
}

export function mapCodexJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string; botId: string },
  stats?: MapCodexStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as CodexJsonlRow;
      out.push(...mapCodexRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}