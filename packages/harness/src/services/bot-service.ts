import { BotCreateSchema, BotPatchSchema } from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";

export class BotService {
  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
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

  async delete(botId: string) {
    await this.registry.deleteBot(this.dataDir, botId);
  }
}