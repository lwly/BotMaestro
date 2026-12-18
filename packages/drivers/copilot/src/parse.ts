import type { RuntimeEvent } from "@botmaestro/protocol";

// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `copilot --version` 形如 `0.0.10 (ee9670d)`；取第一行的版本号。 */
export function parseCopilotVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  if (!line) return null;
  const match = /(\d+\.\d+\.\d+(?:[-+][^\s]*)?)/.exec(line);
  return match ? match[1] : line;
}

/**
 * `copilot -p --output-format json` 的 NDJSON 事件行。
 * 事件形状目前无官方 schema，字段按常见布局宽容解析。
 */
export interface CopilotStreamRow {
  type?: string;
  data?: {
    content?: string;
    message?: string;
    sessionId?: string | null;
    exitCode?: number;
    toolName?: string;
    tool?: string;
    toolCallId?: string;
    id?: string;
    input?: Record<string, unknown>;
    toolInput?: Record<string, unknown>;
    output?: string;
    isError?: boolean;
    failed?: boolean;
  };
}

export interface MapCopilotStats {
  sawMessageDelta: boolean;
  /** stepKey → 步骤摘要；execution_complete 更新行复用 started 时的 summary。 */
  stepSummaries: Map<string, string>;
  unhandledTypes: Record<string, number>;
}

export function newMapCopilotStats(): MapCopilotStats {
  return { sawMessageDelta: false, stepSummaries: new Map(), unhandledTypes: {} };
}

function recordUnhandled(stats: MapCopilotStats | undefined, type: string): void {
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

export function mapCopilotRowToRuntime(
  row: CopilotStreamRow,
  ctx: { threadId: string; turnId: string },
  stats?: MapCopilotStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";
  const data = row.data ?? {};

  switch (type) {
    case "assistant.message_delta": {
      const text = data.content;
      if (!text) return [];
      if (stats) stats.sawMessageDelta = true;
      return [{ ...base, type: "message.delta", delta: text }];
    }
    case "assistant.message": {
      // 事件流已发增量时不再重发整段，避免正文重复
      const text = data.content?.trim();
      if (!text || stats?.sawMessageDelta) return [];
      return [{ ...base, type: "message.delta", delta: text }];
    }
    case "tool.execution_start": {
      const name = data.toolName ?? data.tool ?? data.toolCallId ?? "tool";
      const { summary, input } = summarizeToolInput(name, data.input ?? data.toolInput);
      const stepKey = `copilot:${data.toolCallId ?? data.id ?? name}`;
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
    case "tool.execution_complete": {
      const stepKey = `copilot:${data.toolCallId ?? data.id ?? ""}`;
      const raw = data.output?.trim() ?? "";
      const output = raw.length > 8000 ? `${raw.slice(0, 7997)}…` : raw || undefined;
      return [
        {
          ...base,
          type: "tool.invoked",
          toolName: "ToolResult",
          summary: stats?.stepSummaries.get(stepKey) ?? "工具执行完成",
          ...(output ? { output } : {}),
          ...(data.isError || data.failed ? { failed: true } : {}),
          ...(stepKey === "copilot:" ? {} : { stepKey }),
        },
      ];
    }
    case "session.error":
      return [
        {
          ...base,
          type: "turn.failed",
          code: "COPILOT_ERROR",
          messageZh: data.message ?? "GitHub Copilot CLI turn 失败",
        },
      ];
    case "result":
      return [{ ...base, type: "turn.completed" }];
    default:
      recordUnhandled(stats, type || "(missing)");
      return [];
  }
}

export function mapCopilotJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string },
  stats?: MapCopilotStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as CopilotStreamRow;
      out.push(...mapCopilotRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
