import { botThreadId } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";
import type { Registry } from "./registry.js";

export function buildTurnContext(
  registry: Registry,
  channelId: string,
  botId: string,
  userMessage: string,
): TurnContext {
  const channel = registry.getChannel(channelId)!;
  const bot = registry.getBot(botId)!;
  const cwd = channel.cwd ?? bot.cwd ?? process.cwd();
  const system = [bot.prompt, channel.sharedPrompt].filter(Boolean).join("\n\n");

  return {
    threadId: botThreadId(channelId, botId),
    channelId,
    botId,
    system,
    userMessage,
    cwd,
  };
}