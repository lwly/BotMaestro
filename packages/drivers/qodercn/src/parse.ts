import type { RuntimeEvent } from "@botmaestro/protocol";

// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `qodercn --version` 形如 `qodercn 1.x.x`；取版本号部分作为展示。 */
export function parseQoderCnVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  if (!line) return null;
  const match = /(\d+\.\d+\.\d+(?:[-+][^\s]*)?)/.exec(line);
  return match ? match[1] : line;
}

/**
 * 解析 `qodercn status -o json` / 纯文本输出：
 * 登录返回 JSON 对象；未登录输出 unauthenticated / not logged in 一类文本。
 */
export function parseQoderCnStatus(output: string): boolean | null {
  const text = stripAnsi(output).trim();
  if (!text) return null;
  if (/unauthenticated|not logged in|logged out|please log in/i.test(text)) return false;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed === null || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (record.authenticated === false || record.status === "unauthenticated") return false;
    return true;
  } catch {
    return null;
  }
}

/** 解析 `qodercn --list-models`；无 JSON 时退回纯文本行。 */
export function parseQoderCnModels(output: string): string[] {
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

/** QoderCn stream-json 内容块。 */
export interface QoderCnContentBlock {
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

/**
 * `qodercn -p --output-format stream-json` 的 NDJSON 行。
 * QoderCn CLI 的 flag 面与 Claude Code 同构，事件按相同形状宽容解析。
 */
export interface QoderCnStreamRow {
  type?: string;
  subtype?: string;
  message?: {
    role?: string;
    content?: QoderCnContentBlock[];
  };
  /** result 行的最终回答 */
  result?: string;
  is_error?: boolean;
  error?: string;
}

export interface MapQoderCnStats {
  unhandledTypes: Record<string, number>;
  /** stepKey → 步骤摘要；tool_result 更新行复用 started 时的 summary。 */
  stepSummaries: Map<string, string>;
}

export function newMapQoderCnStats(): MapQoderCnStats {
  return { unhandledTypes: {}, stepSummaries: new Map() };
}

function recordUnhandled(stats: MapQoderCnStats | undefined, type: string): void {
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
    ["command", "file_path", "path", "url", "pattern", "query", "prompt", "skill"]
      .map((key) => input[key])
      .find((value) => typeof value === "string" && value.trim());
  const text = typeof raw === "string" ? raw.trim() : name;
  return {
    summary: text.length > 120 ? `${text.slice(0, 117)}...` : text,
    ...(raw !== undefined ? { input: text } : {}),
  };
}

function toolResultText(block: QoderCnContentBlock): string | undefined {
  if (typeof block.content === "string") return block.content;
  if (Array.isArray(block.content)) {
    return block.content
      .filter((part) => part.type === "text" && part.text)
      .map((part) => part.text!)
      .join("\n");
  }
  return undefined;
}

export function mapQoderCnRowToRuntime(
  row: QoderCnStreamRow,
  ctx: { threadId: string; turnId: string },
  stats?: MapQoderCnStats,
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
          stats?.stepSummaries.set(`qodercn:${id}`, summary);
          events.push({
            ...base,
            type: "tool.invoked",
            toolName: block.name,
            summary,
            ...(input ? { input } : {}),
            stepKey: `qodercn:${id}`,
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
        const stepKey = `qodercn:${block.tool_use_id}`;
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
      if (row.is_error || (row.subtype !== undefined && row.subtype !== "success")) {
        return [
          {
            ...base,
            type: "turn.failed",
            code: "QODERCN_ERROR",
            messageZh:
              row.error ?? row.result ?? `Qoder CN turn 失败（${row.subtype ?? "未知"}）`,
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

export function mapQoderCnJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string },
  stats?: MapQoderCnStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as QoderCnStreamRow;
      out.push(...mapQoderCnRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
