import type { RuntimeEvent } from "@botmaestro/protocol";

// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `claude --version` 形如 `2.1.168 (Claude Code)`；取第一行作为版本展示。 */
export function parseClaudeVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  return line ?? null;
}

/** Claude Code stream-json 内容块。 */
export interface ClaudeContentBlock {
  type?: string;
  text?: string;
  /** tool_use 块 */
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  /** tool_result 块 */
  tool_use_id?: string;
  content?: string | Array<{ type?: string; text?: string }>;
  is_error?: boolean;
}

/** Claude Code `-p --output-format stream-json --verbose` 的 NDJSON 行。 */
export interface ClaudeStreamRow {
  type?: string;
  subtype?: string;
  message?: {
    role?: string;
    content?: ClaudeContentBlock[];
  };
  /** result 行的最终回答 */
  result?: string;
  is_error?: boolean;
  error?: string;
}

export interface MapClaudeStats {
  unhandledTypes: Record<string, number>;
  /** stepKey → 步骤摘要；tool_result 更新行复用 started 时的 summary。 */
  stepSummaries: Map<string, string>;
}

export function newMapClaudeStats(): MapClaudeStats {
  return { unhandledTypes: {}, stepSummaries: new Map() };
}

function recordUnhandled(stats: MapClaudeStats | undefined, type: string): void {
  if (!stats) return;
  stats.unhandledTypes[type] = (stats.unhandledTypes[type] ?? 0) + 1;
}

/** 从工具入参里挑最有信息量的字段做摘要（命令/路径/URL 等）。 */
export function summarizeToolInput(name: string, input: Record<string, unknown> | undefined): {
  summary: string;
  input?: string;
} {
  const raw =
    input &&
    ["command", "file_path", "path", "url", "pattern", "query", "prompt", "skill"]
      .map((key) => input[key])
      .find((value) => typeof value === "string" && value.trim());
  const text = typeof raw === "string" ? raw.trim() : name;
  return {
    summary: text.length > 120 ? `${text.slice(0, 117)}...` : text,
    ...(raw !== undefined ? { input: text } : {}),
  };
}

function toolResultText(block: ClaudeContentBlock): string | undefined {
  if (typeof block.content === "string") return block.content;
  if (Array.isArray(block.content)) {
    return block.content
      .filter((part) => part.type === "text" && part.text)
      .map((part) => part.text!)
      .join("\n");
  }
  return undefined;
}

export function mapClaudeRowToRuntime(
  row: ClaudeStreamRow,
  ctx: { threadId: string; turnId: string },
  stats?: MapClaudeStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "system":
    case "stream_event":
      return [];
    case "assistant": {
      const events: RuntimeEvent[] = [];
      for (const block of row.message?.content ?? []) {
        if (block.type === "text" && block.text) {
          events.push({ ...base, type: "message.delta", delta: block.text });
        } else if (block.type === "tool_use" && block.name) {
          const id = block.id ?? `${block.name}:${events.length}`;
          const { summary, input } = summarizeToolInput(block.name, block.input);
          stats?.stepSummaries.set(`claude:${id}`, summary);
          events.push({
            ...base,
            type: "tool.invoked",
            toolName: block.name,
            summary,
            ...(input ? { input } : {}),
            stepKey: `claude:${id}`,
          });
        }
      }
      return events;
    }
    case "user": {
      // tool_result 行：更新对应步骤的输出与成败（不新增步骤）
      const events: RuntimeEvent[] = [];
      for (const block of row.message?.content ?? []) {
        if (block.type !== "tool_result" || !block.tool_use_id) continue;
        const stepKey = `claude:${block.tool_use_id}`;
        const raw = toolResultText(block) ?? "";
        const output = raw.length > 8000 ? `${raw.slice(0, 7997)}…` : raw || undefined;
        events.push({
          ...base,
          type: "tool.invoked",
          toolName: "ToolResult",
          summary: stats?.stepSummaries.get(stepKey) ?? block.tool_use_id,
          ...(output ? { output } : {}),
          ...(block.is_error ? { failed: true } : {}),
          stepKey,
        });
      }
      return events;
    }
    case "result": {
      if (row.is_error || row.subtype !== "success") {
        return [
          {
            ...base,
            type: "turn.failed",
            code: "CLAUDE_ERROR",
            messageZh:
              row.error ?? row.result ?? `Claude Code turn 失败（${row.subtype ?? "未知"}）`,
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

export function mapClaudeJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string },
  stats?: MapClaudeStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as ClaudeStreamRow;
      out.push(...mapClaudeRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
