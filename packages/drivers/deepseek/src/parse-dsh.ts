import type { RuntimeEvent } from "@botmaestro/protocol";

/**
 * `dsh headless --json` 的 NDJSON 运行事件（实测自 dsh 0.2.x，
 * 源码：@deepseek-ai/dsh-headless/lib/json-stream）。
 *
 * 事件类型：
 * - session    { sessionId, cwd }
 * - status     { phase: "turn_start" | "step_start" | "step_end", turn, step, usage? }
 * - thinking   { text }                    已提交的推理块
 * - text       { text }                    已提交的文本块（分步 commit）
 * - tool_call  { callId, tool, input }
 * - tool_result{ callId, status: "completed" | "error", result }
 * - turn_end   { turn, reason: { kind: "completed" | "error" | ..., error? } }
 * - final      { text }                    终态完整回答（不受截断上限约束）
 */
export interface DshRunEvent {
  type?: string;
  sessionId?: string;
  cwd?: string;
  phase?: string;
  turn?: number;
  step?: number;
  reason?: {
    kind?: string;
    error?: { message?: string; code?: string };
  };
  text?: string;
  callId?: string;
  tool?: string;
  input?: unknown;
  status?: string;
  result?: string;
  truncated?: boolean;
}

export interface MapDshStats {
  unhandledTypes: Record<string, number>;
}

function recordUnhandled(stats: MapDshStats | undefined, type: string): void {
  if (!stats) return;
  stats.unhandledTypes[type] = (stats.unhandledTypes[type] ?? 0) + 1;
}

/** 从 tool_call.input 提炼一行摘要：bash 类取 command，其余 JSON 压缩截断；空输入回退工具名。 */
export function dshToolSummary(tool: string, input: unknown): string {
  const command =
    typeof input === "object" &&
    input !== null &&
    typeof (input as { command?: unknown }).command === "string"
      ? (input as { command: string }).command.trim()
      : "";
  const raw = command || JSON.stringify(input ?? {});
  if (!raw || raw === "{}") return tool;
  const trimmed = raw.length > 120 ? `${raw.slice(0, 117)}...` : raw;
  return trimmed || tool;
}

/** 完整入参序列化：对象转 JSON（单行），其余原样。 */
function dshToolInput(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input === "string") return input;
  try {
    return JSON.stringify(input);
  } catch {
    return String(input);
  }
}

/** 工具输出截断到 8000 字符（对齐 Codex 映射的上限）。 */
function clampOutput(raw: string): string | undefined {
  const text = raw.trim();
  return text.length > 8000 ? `${text.slice(0, 7997)}…` : text || undefined;
}

/**
 * 把一行 dsh --json 事件映射为 RuntimeEvent。
 * 返回数组：一行可能触发 0~1 条事件；tool_call / tool_result 均映射为
 * tool.invoked（started / 更新），由 stepKey=callId 聚合。
 */
export function mapDshRowToRuntime(
  row: DshRunEvent,
  ctx: { threadId: string; turnId: string; botId: string },
  stats?: MapDshStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "session":
    case "status":
      // session 信息与 turn/step 生命周期由 driver 自身管理，不透传
      return [];
    case "thinking":
      // 与 Codex 映射对齐：推理内容不进对话流
      return [];
    case "text":
      if (!row.text) return [];
      return [{ ...base, type: "message.delta", delta: row.text }];
    case "tool_call": {
      const tool = row.tool ?? "tool";
      return [
        {
          ...base,
          type: "tool.invoked",
          toolName: tool,
          summary: dshToolSummary(tool, row.input),
          input: dshToolInput(row.input),
          stepKey: row.callId ?? `${tool}:${Date.now()}`,
        },
      ];
    }
    case "tool_result": {
      const failed = row.status === "error";
      return [
        {
          ...base,
          type: "tool.invoked",
          toolName: row.tool ?? "tool",
          summary: row.tool ?? "tool",
          output: row.result ? clampOutput(row.result) : undefined,
          failed: failed || undefined,
          stepKey: row.callId ?? undefined,
        },
      ];
    }
    case "final":
      // 终态文本由 driver 决定是否补发（仅当全程没有 text 事件时兜底）
      return [];
    default:
      recordUnhandled(stats, type || "(missing)");
      return [];
  }
}

/** turn_end.reason.kind → 是否成功终态。 */
export function dshReasonSucceeded(reason: DshRunEvent["reason"]): boolean {
  return reason?.kind === "completed";
}

/** turn_end reason → 失败描述（错误消息优先，退化为 kind）。 */
export function dshReasonFailure(reason: DshRunEvent["reason"]): {
  code: string;
  messageZh: string;
} {
  const message = reason?.error?.message ?? `DeepSeek Harness 任务终止（${reason?.kind ?? "unknown"}）`;
  const code = reason?.error?.code ?? "DSH_TURN_FAILED";
  return { code, messageZh: message };
}

/**
 * 从 `dsh -V` 输出提取版本号。
 * runCapture 会合并 stderr：桌面版 dsh 会先吐一行 Electron 噪音
 * （如 "[1128/...ERROR:electron/...]"），需过滤后取语义版本行。
 */
export function parseDshVersion(output: string): string | null {
  const line = output
    .split("\n")
    .map((l) => l.trim())
    .find((l) => /^v?\d+\.\d+\.\d+/i.test(l));
  return line ?? null;
}
