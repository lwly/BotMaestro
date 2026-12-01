import type { TurnContext } from "./spi.js";

/**
 * CLI 引擎没有统一的 system 通道：把人设、项目共享指令、队长分派说明
 * 放在用户消息前面。DeepSeek API Driver 仍走独立的 system 消息，不经过这里。
 */
export function formatPromptWithHistory(ctx: TurnContext): string {
  const body = !ctx.history?.length
    ? ctx.userMessage
    : `${ctx.history
        .map((h) => (h.role === "user" ? `User: ${h.content}` : `Assistant: ${h.content}`))
        .join("\n")}\n\nUser: ${ctx.userMessage}`;
  const system = ctx.system.trim();
  return system ? `${system}\n\n${body}` : body;
}
