import type { RuntimeEvent } from "@botmaestro/protocol";

// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `gemini --version` 形如 `gemini - 0.14.0`；取版本号部分作为展示。 */
export function parseGeminiVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  if (!line) return null;
  const match = /(\d+\.\d+\.\d+(?:[-+][^\s]*)?)/.exec(line);
  return match ? match[1] : line;
}

/** 解析 `gemini --list-models`；无 JSON 时退回纯文本行。 */
export function parseGeminiModels(output: string): string[] {
  const text = stripAnsi(output).trim();
  const ids = new Set<string>();
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string") {
          if (item.trim()) ids.add(item.trim());
        } else if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          const id = record.id ?? record.model ?? record.modelId ?? record.name;
          if (typeof id === "string" && id.trim()) ids.add(id.trim());
        }
      }
    }
  } catch {
    // 纯文本回退
  }
  if (ids.size === 0) {
    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim().replace(/\s*\(default\)\s*$/i, "").replace(/^\*?\s*/, "");
      if (!/^[A-Za-z][A-Za-z0-9._\-/:]*$/.test(line)) continue;
      if (/^(available models|model|models)/i.test(line)) continue;
      ids.add(line);
    }
  }
  return [...ids].sort();
}

/**
 * `gemini -p --output-format stream-json` 的 NDJSON 事件行：
 * init / message / tool_use / tool_result / error，终态 result。
 * 逐行 schema 未逐字段公开，字段按常见布局宽容解析。
 */
export interface GeminiStreamRow {
  type?: string;
  /** message 行的增量或整段文本 */
  delta?: string;
  content?: string | Array<{ type?: string; text?: string }>;
  /** tool_use 行 */
  tool_name?: string;
  name?: string;
  tool_id?: string;
  id?: string;
  args?: Record<string, unknown>;
  input?: Record<string, unknown>;
  /** tool_result 行 */
  output?: string;
  /** error 行 */
  message?: string;
  error?: { message?: string } | string;
  /** result 行 */
  status?: string;
  error_message?: string;
}

export interface MapGeminiStats {
  /** stepKey → 步骤摘要；tool_result 更新行复用 started 时的 summary。 */
  stepSummaries: Map<string, string>;
  unhandledTypes: Record<string, number>;
}

export function newMapGeminiStats(): MapGeminiStats {
  return { stepSummaries: new Map(), unhandledTypes: {} };
}

function recordUnhandled(stats: MapGeminiStats | undefined, type: string): void {
  if (!stats) return;
  stats.unhandledTypes[type] = (stats.unhandledTypes[type] ?? 0) + 1;
}

/** 从工具入参里挑最有信息量的字段做摘要（命令/路径/URL 等）。 */
function summarizeToolInput(
  name: string,
  input: Record<string, unknown> | undefined,
): { summary: string; input?: string } {
  const raw =
    input &&
    ["command", "file_path", "path", "url", "pattern", "query", "prompt"]
      .map((key) => input[key])
      .find((value) => typeof value === "string" && value.trim());
  const text = typeof raw === "string" ? raw.trim() : name;
  return {
    summary: text.length > 120 ? `${text.slice(0, 117)}...` : text,
    ...(raw !== undefined ? { input: text } : {}),
  };
}

function messageText(row: GeminiStreamRow): string | null {
  if (row.delta) return row.delta;
  if (typeof row.content === "string") return row.content;
  if (Array.isArray(row.content)) {
    const text = row.content
      .filter((block) => block.type === "text" && block.text)
      .map((block) => block.text!)
      .join("");
    return text || null;
  }
  return null;
}

function errorText(row: GeminiStreamRow): string {
  if (typeof row.error === "string") return row.error;
  if (row.error?.message) return row.error.message;
  return row.message ?? row.error_message ?? "Gemini CLI turn 失败";
}

export function mapGeminiRowToRuntime(
  row: GeminiStreamRow,
  ctx: { threadId: string; turnId: string },
  stats?: MapGeminiStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "init":
      return [];
    case "message": {
      const text = messageText(row);
      if (!text) return [];
      return [{ ...base, type: "message.delta", delta: text }];
    }
    case "tool_use": {
      const name = row.tool_name ?? row.name ?? "tool";
      const { summary, input } = summarizeToolInput(name, row.args ?? row.input);
      const stepKey = `gemini:${row.tool_id ?? row.id ?? name}`;
      stats?.stepSummaries.set(stepKey, summary);
      return [
        {
          ...base,
          type: "tool.invoked",
          toolName: name,
          summary,
          ...(input ? { input } : {}),
          stepKey,
        },
      ];
    }
    case "tool_result": {
      const name = row.tool_name ?? row.name ?? "tool";
      const stepKey = `gemini:${row.tool_id ?? row.id ?? name}`;
      const raw = row.output?.trim() ?? "";
      const output = raw.length > 8000 ? `${raw.slice(0, 7997)}…` : raw || undefined;
      return [
        {
          ...base,
          type: "tool.invoked",
          toolName: "ToolResult",
          summary: stats?.stepSummaries.get(stepKey) ?? name,
          ...(output ? { output } : {}),
          stepKey,
        },
      ];
    }
    case "error":
      return [
        {
          ...base,
          type: "turn.failed",
          code: "GEMINI_ERROR",
          messageZh: errorText(row),
        },
      ];
    case "result": {
      if (row.status && /error|fail/i.test(row.status)) {
        return [
          {
            ...base,
            type: "turn.failed",
            code: "GEMINI_ERROR",
            messageZh: errorText(row),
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

export function mapGeminiJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string },
  stats?: MapGeminiStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as GeminiStreamRow;
      out.push(...mapGeminiRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
