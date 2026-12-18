import type { RuntimeEvent } from "@botmaestro/protocol";

// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `opencode --version` 形如 `1.14.25`；取第一行作为版本展示。 */
export function parseOpencodeVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  return line ?? null;
}

/** 解析 `opencode models`：每行 `provider/model`（如 `opencode/gpt-5-nano`）。 */
export function parseOpencodeModels(output: string): string[] {
  const ids = new Set<string>();
  for (const rawLine of stripAnsi(output).split("\n")) {
    const line = rawLine.trim();
    if (!/^[A-Za-z][A-Za-z0-9._-]*\/[A-Za-z][A-Za-z0-9._-]*$/.test(line)) continue;
    ids.add(line);
  }
  return [...ids].sort();
}

/** `opencode run --format json` 的事件行（type + part/error）。 */
export interface OpencodeStreamRow {
  type?: string;
  timestamp?: number;
  sessionID?: string;
  /** text / tool_use / step_start / step_finish / reasoning 行携带 */
  part?: {
    id?: string;
    type?: string;
    tool?: string;
    text?: string;
    time?: { end?: number };
    state?: {
      status?: string;
      input?: Record<string, unknown>;
      output?: string;
      error?: string;
    };
  };
  /** error 行携带 */
  error?: {
    name?: string;
    data?: { message?: string };
  };
}

export interface MapOpencodeStats {
  unhandledTypes: Record<string, number>;
}

export function newMapOpencodeStats(): MapOpencodeStats {
  return { unhandledTypes: {} };
}

function recordUnhandled(stats: MapOpencodeStats | undefined, type: string): void {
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

export function mapOpencodeRowToRuntime(
  row: OpencodeStreamRow,
  ctx: { threadId: string; turnId: string },
  stats?: MapOpencodeStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "step_start":
    case "step_finish":
    case "reasoning":
      return [];
    case "text": {
      // json 模式只在 text part 完结（time.end）时输出
      const text = row.part?.text?.trim();
      if (!text) return [];
      return [{ ...base, type: "message.delta", delta: text }];
    }
    case "tool_use": {
      const part = row.part;
      if (!part?.tool) return [];
      const { summary, input } = summarizeToolInput(part.tool, part.state?.input);
      const raw = part.state?.output?.trim() ?? "";
      const output = raw.length > 8000 ? `${raw.slice(0, 7997)}…` : raw || undefined;
      const failed = part.state?.status === "error";
      return [
        {
          ...base,
          type: "tool.invoked",
          toolName: part.tool,
          summary: failed && part.state?.error ? part.state.error : summary,
          ...(input ? { input } : {}),
          ...(output ? { output } : {}),
          ...(failed ? { failed: true } : {}),
          stepKey: `opencode:${part.id ?? part.tool}`,
        },
      ];
    }
    case "error": {
      const message =
        row.error?.data?.message ?? row.error?.name ?? "OpenCode turn 失败";
      return [
        {
          ...base,
          type: "turn.failed",
          code: "OPENCODE_ERROR",
          messageZh: message,
        },
      ];
    }
    default:
      recordUnhandled(stats, type || "(missing)");
      return [];
  }
}

export function mapOpencodeJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string },
  stats?: MapOpencodeStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as OpencodeStreamRow;
      out.push(...mapOpencodeRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
