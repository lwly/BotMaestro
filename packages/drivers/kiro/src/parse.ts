import type { RuntimeEvent } from "@botmaestro/protocol";

// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `kiro-cli --version` 形如 `kiro-cli 3.6.0`；取版本号部分作为展示。 */
export function parseKiroVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  if (!line) return null;
  const match = /(\d+\.\d+\.\d+(?:[-+][^\s]*)?)/.exec(line);
  return match ? match[1] : line;
}

/**
 * 解析 `kiro-cli whoami --format json` / 纯文本输出：
 * 登录返回 JSON 对象；未登录打印 "Not logged in"，且 --format json 下为 `{"account":null}`（退出码 1）。
 */
export function parseKiroWhoami(output: string): boolean | null {
  const text = stripAnsi(output).trim();
  if (!text) return null;
  if (/not logged in|please log in/i.test(text)) return false;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed === null || typeof parsed !== "object") return null;
    if ("account" in (parsed as Record<string, unknown>)) {
      return (parsed as Record<string, unknown>).account !== null;
    }
    return true;
  } catch {
    return null;
  }
}

/** 解析 `kiro-cli chat --list-models --format json`；无 JSON 时退回纯文本行。 */
export function parseKiroModels(output: string): string[] {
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

/** ACP 内容块（agent_message_chunk / tool_call 的 content）。 */
export interface KiroContentBlock {
  type?: string;
  text?: string;
}

export interface KiroSessionUpdate {
  sessionUpdate?: string;
  content?: KiroContentBlock | KiroContentBlock[];
  toolCallId?: string;
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: Record<string, unknown>;
}

/**
 * `kiro-cli chat --output-format stream-json` 的事件行：
 * 信封为 `{type, data}`——runStarted / sessionUpdate（ACP 更新）/
 * runFinished（finalText）/ runError（stage、message、errorType）。
 */
export interface KiroStreamRow {
  type?: string;
  data?: {
    sessionId?: string | null;
    update?: KiroSessionUpdate;
    finalText?: string;
    stage?: string;
    message?: string;
    errorType?: string;
    retryErrorType?: string;
  };
}

export interface MapKiroStats {
  sawMessageDelta: boolean;
  unhandledTypes: Record<string, number>;
}

export function newMapKiroStats(): MapKiroStats {
  return { sawMessageDelta: false, unhandledTypes: {} };
}

function recordUnhandled(stats: MapKiroStats | undefined, type: string): void {
  if (!stats) return;
  stats.unhandledTypes[type] = (stats.unhandledTypes[type] ?? 0) + 1;
}

function contentText(content: KiroContentBlock | KiroContentBlock[] | undefined): string {
  if (!content) return "";
  const blocks = Array.isArray(content) ? content : [content];
  return blocks
    .filter((block) => block.type === "text" || (!block.type && typeof block.text === "string"))
    .map((block) => block.text ?? "")
    .join("")
    .trim();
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

export function mapKiroRowToRuntime(
  row: KiroStreamRow,
  ctx: { threadId: string; turnId: string },
  stats?: MapKiroStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";
  const data = row.data ?? {};

  switch (type) {
    case "runStarted":
      return [];
    case "sessionUpdate": {
      const update = data.update;
      const kind = update?.sessionUpdate ?? "";
      if (kind === "agent_message_chunk") {
        const text = contentText(update?.content);
        if (!text) return [];
        if (stats) stats.sawMessageDelta = true;
        return [{ ...base, type: "message.delta", delta: text }];
      }
      if (kind === "tool_call" || kind === "tool_call_update") {
        const name = update?.title ?? update?.toolCallId ?? "tool";
        const { summary, input } = summarizeToolInput(name, update?.rawInput);
        const failed = update?.status === "failed";
        return [
          {
            ...base,
            type: "tool.invoked",
            toolName: name,
            summary,
            ...(input ? { input } : {}),
            ...(failed ? { failed: true } : {}),
            stepKey: `kiro:${update?.toolCallId ?? name}`,
          },
        ];
      }
      recordUnhandled(stats, `sessionUpdate:${kind || "(missing)"}`);
      return [];
    }
    case "runFinished": {
      const finalText = data.finalText?.trim();
      const events: RuntimeEvent[] = [];
      if (finalText && !stats?.sawMessageDelta) {
        events.push({ ...base, type: "message.delta", delta: finalText });
      }
      events.push({ ...base, type: "turn.completed" });
      return events;
    }
    case "runError": {
      const authStage = data.stage === "auth";
      const message = data.message ?? data.errorType ?? data.stage ?? "Kiro turn 失败";
      return [
        {
          ...base,
          type: "turn.failed",
          ...(authStage ? { code: "AUTH_REQUIRED" as const } : { code: "KIRO_ERROR" as const }),
          messageZh: message,
        },
      ];
    }
    default:
      recordUnhandled(stats, type || "(missing)");
      return [];
  }
}

export function mapKiroJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string },
  stats?: MapKiroStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as KiroStreamRow;
      out.push(...mapKiroRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
