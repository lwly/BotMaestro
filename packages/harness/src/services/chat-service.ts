import { SendMessageRequestSchema } from "@botmaestro/protocol";
import { buildTurnContext } from "../domain/turn-context.js";
import type { Registry } from "../domain/registry.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import type { TurnManager } from "../runtime/turn-manager.js";

export class ChatService {
  constructor(
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    private readonly turns: TurnManager,
  ) {}

  async sendBotMessage(
    channelId: string,
    botId: string,
    body: unknown,
  ): Promise<{ turnId: string; threadId: string; status: "started" }> {
    const payload = SendMessageRequestSchema.parse(body);
    this.registry.assertBotOnChannel(channelId, botId);
    const bot = this.registry.getBot(botId)!;
    const ctx = buildTurnContext(this.registry, channelId, botId, payload.text);

    await this.transcripts.append(ctx.threadId, {
      kind: "message",
      role: "user",
      text: payload.text,
      ts: new Date().toISOString(),
    });

    const { turnId, threadId } = await this.turns.startBotTurn(ctx, bot);
    return { turnId, threadId, status: "started" };
  }
}