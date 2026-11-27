import { BotCreateSchema, BotPatchSchema } from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";

export class BotService {
  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
    private readonly transcripts: TranscriptStore,
  ) {}

  list() {
    return this.registry.listBots();
  }

  get(botId: string) {
    return this.registry.requireBot(botId);
  }

  async create(body: unknown) {
    const bot = BotCreateSchema.parse(body);
    return this.registry.createBot(this.dataDir, bot);
  }

  async patch(botId: string, body: unknown) {
    const patch = BotPatchSchema.parse(body);
    return this.registry.patchBot(this.dataDir, botId, patch);
  }

  /** 删除 Bot：被小队引用时 409；否则级联删除其全部会话并清理 transcript。 */
  async delete(botId: string) {
    const { removedSessionIds } = await this.registry.deleteBot(this.dataDir, botId);
    for (const sessionId of removedSessionIds) {
      await this.transcripts.clear(sessionId);
    }
  }

  /** 删除前影响统计（OQ-N9）：引用该 Bot 的会话数。 */
  impact(botId: string) {
    this.registry.requireBot(botId);
    return {
      targetType: "bot" as const,
      targetId: botId,
      sessionCount: this.registry.sessionsReferencingTarget("bot", botId).length,
    };
  }
}
