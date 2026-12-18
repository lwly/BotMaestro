import type { RuntimeEvent } from "@botmaestro/protocol";

// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `grok --version` 形如 `grok 2.3.1`；取版本号部分作为展示。 */
export function parseGrokVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  if (!line) return null;
  const match = /(\d+\.\d+\.\d+(?:[-+][^\s]*)?)/.exec(line);
  return match ? match[1] : line;
}

/** 解析 `grok models`；无 JSON 时退回纯文本行。 */
export function parseGrokModels(output: string): string[] {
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
      if (/^(available models|model)/i.test(line)) continue;
      ids.add(line);
    }
  }
  return [...ids].sort();
}

/**
 * `grok -p --output-format streaming-json` 的 NDJSON 事件行。
 * 官方未公开逐行 schema，字段按常见布局宽容解析；text/thought 之外
 * 的工具与错误类型都做兜底映射，完成以进程退出为准。
 */
export interface GrokStreamRow {
  type?: string;
  text?: string;
  delta?: string;
  name?: string;
  toolName?: string;
  id?: string;
  input?: Record<string, unknown>;
  args?: Record<string, unknown>;
  output?: string;
  message?: string;
  data?: {
    text?: string;
    message?: string;
    name?: string;
    toolName?: string;
    id?: string;
    input?: Record<string, unknown>;
    output?: string;
  };
  error?: { message?: string } | string;
}

export interface MapGrokStats {
  sawMessageDelta: boolean;
  /** stepKey → 步骤摘要；tool_result 更新行复用 started 时的 summary。 */
  stepSummaries: Map<string, string>;
  unhandledTypes: Record<string, number>;
}

export function newMapGrokStats(): MapGrokStats {
  return { sawMessageDelta: false, stepSummaries: new Map(), unhandledTypes: {} };
}

function recordUnhandled(stats: MapGrokStats | undefined, type: string): void {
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

function errorText(row: GrokStreamRow): string {
  if (typeof row.error === "string") return row.error;
  if (row.error?.message) return row.error.message;
  return row.message ?? row.data?.message ?? "Grok turn 失败";
}

export function mapGrokRowToRuntime(
  row: GrokStreamRow,
  ctx: { threadId: string; turnId: string },
  stats?: MapGrokStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "text": {
      const text = row.text ?? row.delta ?? row.data?.text;
      if (!text) return [];
      if (stats) stats.sawMessageDelta = true;
      return [{ ...base, type: "message.delta", delta: text }];
    }
    case "thought":
      return [];
    case "tool":
    case "tool_use":
    case "tool_call": {
      const name = row.toolName ?? row.name ?? row.data?.toolName ?? row.data?.name ?? "tool";
      const { summary, input } = summarizeToolInput(name, row.input ?? row.args ?? row.data?.input);
      const stepKey = `grok:${row.id ?? row.data?.id ?? name}`;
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
      const name = row.toolName ?? row.name ?? row.data?.name ?? "tool";
      const stepKey = `grok:${row.id ?? row.data?.id ?? name}`;
      const raw = (row.output ?? row.data?.output ?? "").trim();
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
          code: "GROK_ERROR",
          messageZh: errorText(row),
        },
      ];
    case "result":
      return [{ ...base, type: "turn.completed" }];
    default:
      recordUnhandled(stats, type || "(missing)");
      return [];
  }
}

export function mapGrokJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string },
  stats?: MapGrokStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as GrokStreamRow;
      out.push(...mapGrokRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
