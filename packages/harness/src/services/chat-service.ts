import { SendMessageRequestSchema } from "@botmaestro/protocol";
import { buildTurnContext } from "../domain/turn-context.js";
import { withTranscriptHistory } from "../domain/transcript-history.js";
import type { Registry } from "../domain/registry.js";
import { saveUploads } from "../persistence/uploads.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import type { TeamOrchestrator } from "../runtime/team-orchestrator.js";
import type { TurnManager } from "../runtime/turn-manager.js";

export class ChatService {
  constructor(
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    private readonly turns: TurnManager,
    private readonly orchestrator: TeamOrchestrator,
    private readonly dataDir: string,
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
    if (payload.images?.length) {
      ctx.images = payload.images;
      ctx.imagePaths = await saveUploads(this.dataDir, ctx.threadId, payload.images);
    }
    const withHistory = await withTranscriptHistory(this.transcripts, ctx);

    await this.transcripts.append(ctx.threadId, {
      kind: "message",
      role: "user",
      text: payload.text,
      ts: new Date().toISOString(),
      ...(payload.images?.length ? { images: payload.images } : {}),
    });

    const { turnId, threadId } = await this.turns.startBotTurn(withHistory, bot);
    return { turnId, threadId, status: "started" };
  }

  async sendTeamMessage(
    channelId: string,
    teamId: string,
    body: unknown,
  ): Promise<{ turnId: string; threadId: string; status: "started" }> {
    const payload = SendMessageRequestSchema.parse(body);
    return this.orchestrator.runTeamTurn(channelId, teamId, payload.text, payload.images);
  }
}