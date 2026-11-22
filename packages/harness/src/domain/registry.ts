import type { BotMeta, Channel } from "@botmaestro/protocol";
import { dataPath, readJsonFile, writeJsonAtomic } from "../persistence/json-store.js";
import { AppError } from "../http/middleware/error-handler.js";

export class Registry {
  private channels: Channel[] = [];
  private bots = new Map<string, BotMeta>();

  static async load(dataDir: string): Promise<Registry> {
    const reg = new Registry();
    reg.channels = await readJsonFile(dataPath(dataDir, "channels.json"), []);
    const botIds = new Set<string>();
    for (const ch of reg.channels) {
      for (const id of ch.botIds) botIds.add(id);
    }
    for (const botId of botIds) {
      const bot = await readJsonFile<BotMeta | null>(
        dataPath(dataDir, "bots", botId, "meta.json"),
        null,
      );
      if (bot) reg.bots.set(botId, bot);
    }
    return reg;
  }

  getChannel(channelId: string): Channel | undefined {
    return this.channels.find((c) => c.id === channelId);
  }

  getBot(botId: string): BotMeta | undefined {
    return this.bots.get(botId);
  }

  assertBotOnChannel(channelId: string, botId: string): void {
    const channel = this.getChannel(channelId);
    if (!channel) {
      throw new AppError("NOT_FOUND", `频道 ${channelId} 不存在`, 404);
    }
    if (!channel.botIds.includes(botId)) {
      throw new AppError("NOT_FOUND", `Bot ${botId} 不在该频道`, 404);
    }
    const bot = this.getBot(botId);
    if (!bot) {
      throw new AppError("NOT_FOUND", `Bot ${botId} 不存在`, 404);
    }
  }

  async saveChannel(dataDir: string, channel: Channel): Promise<void> {
    const idx = this.channels.findIndex((c) => c.id === channel.id);
    if (idx >= 0) this.channels[idx] = channel;
    else this.channels.push(channel);
    await writeJsonAtomic(dataPath(dataDir, "channels.json"), this.channels);
  }
}