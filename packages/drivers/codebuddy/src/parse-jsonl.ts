import type { RuntimeEvent } from "@botmaestro/protocol";

/** CodeBuddy `-p --output-format stream-json` 行（官方 headless 形状 + fixture）。 */
export interface CodeBuddyContentBlock {
  type?: string;
  text?: string;
  name?: string;
  input?: Record<string, unknown>;
  id?: string;
  tool_use_id?: string;
  content?: string | unknown;
  /** tool_result 块的失败标记（stream-json 形状）。 */
  is_error?: boolean;
}

export interface CodeBuddyJsonlRow {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  error?: string;
  message?: {
    role?: string;
    content?: CodeBuddyContentBlock[] | string;
  };
}

export interface MapCodeBuddyStats {
  unhandledTypes: Record<string, number>;
}

function recordUnhandled(stats: MapCodeBuddyStats | undefined, type: string): void {
  if (!stats) return;
  stats.unhandledTypes[type] = (stats.unhandledTypes[type] ?? 0) + 1;
}

function contentBlocks(
  content: CodeBuddyContentBlock[] | string | undefined,
): CodeBuddyContentBlock[] {
  if (!content) return [];
  if (typeof content === "string") return [{ type: "text", text: content }];
  return content;
}

function blockSummary(input: Record<string, unknown>, fallback: string): string {
  if (typeof input.command === "string") return input.command;
  if (typeof input.path === "string") return input.path;
  return fallback;
}

function mapAssistantBlocks(
  blocks: CodeBuddyContentBlock[],
  base: { v: 1; threadId: string; turnId: string },
): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  for (const block of blocks) {
    if (block.type === "text" && block.text) {
      events.push({ ...base, type: "message.delta", delta: block.text });
    } else if (block.type === "tool_use" && block.name) {
      const input = block.input ?? {};
      const full = blockSummary(input, block.name);
      events.push({
        ...base,
        type: "tool.invoked",
        toolName: block.name,
        summary: String(full).slice(0, 200),
        input: String(full),
        stepKey: block.id,
      });
    }
  }
  return events;
}

/** user 行携带 tool_result：按 tool_use_id 关联更新对应步骤的输出/失败态。 */
function mapToolResults(
  blocks: CodeBuddyContentBlock[],
  base: { v: 1; threadId: string; turnId: string },
): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  for (const block of blocks) {
    if (block.type !== "tool_result" || !block.tool_use_id) continue;
    const output =
      typeof block.content === "string"
        ? block.content
        : block.content == null
          ? ""
          : JSON.stringify(block.content);
    events.push({
      ...base,
      type: "tool.invoked",
      toolName: block.name ?? "tool",
      summary: block.is_error ? "工具执行失败" : "工具执行完成",
      output: output.slice(0, 8000) || undefined,
      failed: block.is_error === true ? true : undefined,
      stepKey: block.tool_use_id,
    });
  }
  return events;
}

export function mapCodeBuddyRowToRuntime(
  row: CodeBuddyJsonlRow,
  ctx: { threadId: string; turnId: string; botId: string },
  stats?: MapCodeBuddyStats,
): RuntimeEvent[] {
  const base = {
    v: 1 as const,
    threadId: ctx.threadId,
    turnId: ctx.turnId,
  };
  const type = row.type ?? "";

  switch (type) {
    case "system":
      return [];
    case "user":
      return mapToolResults(contentBlocks(row.message?.content), base);
    case "assistant":
      return mapAssistantBlocks(contentBlocks(row.message?.content), base);
    case "result": {
      if (
        row.is_error ||
        (row.subtype && row.subtype !== "success") ||
        row.error
      ) {
        return [
          {
            ...base,
            type: "turn.failed",
            code: "CODEBUDDY_ERROR",
            messageZh:
              row.error ??
              row.result ??
              (row.subtype ? `CodeBuddy ${row.subtype}` : "CodeBuddy turn 失败"),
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

export function mapCodeBuddyJsonlText(
  text: string,
  ctx: { threadId: string; turnId: string; botId: string },
  stats?: MapCodeBuddyStats,
): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as CodeBuddyJsonlRow;
      out.push(...mapCodeBuddyRowToRuntime(row, ctx, stats));
    } catch {
      recordUnhandled(stats, "(invalid-json)");
    }
  }
  return out;
}
