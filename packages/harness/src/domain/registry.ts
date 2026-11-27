import { mkdir, rm } from "node:fs/promises";
import type { BotMeta, BotPatch, Channel, TeamMeta } from "@botmaestro/protocol";
import { dataPath, readJsonFile, writeJsonAtomic } from "../persistence/json-store.js";
import { AppError } from "../http/middleware/error-handler.js";

export class Registry {
  private channels: Channel[] = [];
  private bots = new Map<string, BotMeta>();
  private teams = new Map<string, TeamMeta>();

  static async load(dataDir: string): Promise<Registry> {
    const reg = new Registry();
    reg.channels = await readJsonFile(dataPath(dataDir, "channels.json"), []);

    const botIds = new Set<string>();
    const teamIds = new Set<string>();
    for (const ch of reg.channels) {
      for (const id of ch.botIds) botIds.add(id);
      for (const id of ch.teamIds) teamIds.add(id);
    }
    const diskBots = await reg.loadAllBotIds(dataDir);
    for (const id of diskBots) botIds.add(id);
    const diskTeams = await reg.loadAllTeamIds(dataDir);
    for (const id of diskTeams) teamIds.add(id);

    for (const botId of botIds) {
      const bot = await readJsonFile<BotMeta | null>(
        dataPath(dataDir, "bots", botId, "meta.json"),
        null,
      );
      if (bot) reg.bots.set(botId, bot);
    }
    for (const teamId of teamIds) {
      const team = await readJsonFile<TeamMeta | null>(
        dataPath(dataDir, "teams", teamId, "meta.json"),
        null,
      );
      if (team) reg.teams.set(teamId, team);
    }
    return reg;
  }

  private async loadAllTeamIds(dataDir: string): Promise<string[]> {
    const { readdir } = await import("node:fs/promises");
    const root = dataPath(dataDir, "teams");
    try {
      const entries = await readdir(root, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  }

  private async loadAllBotIds(dataDir: string): Promise<string[]> {
    const { readdir } = await import("node:fs/promises");
    const root = dataPath(dataDir, "bots");
    try {
      const entries = await readdir(root, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  }

  listChannels(): Channel[] {
    return [...this.channels];
  }

  listBots(): BotMeta[] {
    return [...this.bots.values()];
  }

  listTeams(): TeamMeta[] {
    return [...this.teams.values()];
  }

  getTeam(teamId: string): TeamMeta | undefined {
    return this.teams.get(teamId);
  }

  requireTeam(teamId: string): TeamMeta {
    const team = this.getTeam(teamId);
    if (!team) throw new AppError("NOT_FOUND", `小队 ${teamId} 不存在`, 404);
    return team;
  }

  botReferencedByTeam(botId: string): string | null {
    for (const team of this.teams.values()) {
      if (team.captainBotId === botId) return team.id;
      if (team.memberBotIds.includes(botId)) return team.id;
    }
    return null;
  }

  getChannel(channelId: string): Channel | undefined {
    return this.channels.find((c) => c.id === channelId);
  }

  getBot(botId: string): BotMeta | undefined {
    return this.bots.get(botId);
  }

  requireChannel(channelId: string): Channel {
    const ch = this.getChannel(channelId);
    if (!ch) throw new AppError("NOT_FOUND", `频道 ${channelId} 不存在`, 404);
    return ch;
  }

  requireBot(botId: string): BotMeta {
    const bot = this.getBot(botId);
    if (!bot) throw new AppError("NOT_FOUND", `Bot ${botId} 不存在`, 404);
    return bot;
  }

  assertTeamOnChannel(channelId: string, teamId: string): void {
    const channel = this.requireChannel(channelId);
    if (!channel.teamIds.includes(teamId)) {
      throw new AppError("NOT_FOUND", `小队 ${teamId} 不在该频道`, 404);
    }
    this.requireTeam(teamId);
  }

  assertBotOnChannel(channelId: string, botId: string): void {
    const channel = this.requireChannel(channelId);
    if (!channel.botIds.includes(botId)) {
      throw new AppError("NOT_FOUND", `Bot ${botId} 不在该频道`, 404);
    }
    this.requireBot(botId);
  }

  async persistChannels(dataDir: string): Promise<void> {
    await writeJsonAtomic(dataPath(dataDir, "channels.json"), this.channels);
  }

  async saveBot(dataDir: string, bot: BotMeta): Promise<void> {
    await mkdir(dataPath(dataDir, "bots", bot.id), { recursive: true });
    await writeJsonAtomic(dataPath(dataDir, "bots", bot.id, "meta.json"), bot);
    this.bots.set(bot.id, bot);
  }

  async createChannel(dataDir: string, channel: Channel): Promise<Channel> {
    if (this.getChannel(channel.id)) {
      throw new AppError("VALIDATION", `频道 ${channel.id} 已存在`, 400);
    }
    this.channels.push(channel);
    await this.persistChannels(dataDir);
    return channel;
  }

  async patchChannel(
    dataDir: string,
    channelId: string,
    patch: Partial<Omit<Channel, "id">>,
  ): Promise<Channel> {
    const ch = this.requireChannel(channelId);
    const next: Channel = { ...ch, ...patch, id: channelId };
    const idx = this.channels.findIndex((c) => c.id === channelId);
    this.channels[idx] = next;
    await this.persistChannels(dataDir);
    return next;
  }

  async deleteChannel(dataDir: string, channelId: string): Promise<void> {
    if (this.channels.length <= 1) {
      throw new AppError("LAST_CHANNEL", "至少保留一个频道", 400);
    }
    const idx = this.channels.findIndex((c) => c.id === channelId);
    if (idx < 0) throw new AppError("NOT_FOUND", `频道 ${channelId} 不存在`, 404);
    this.channels.splice(idx, 1);
    await this.persistChannels(dataDir);
  }

  async createBot(dataDir: string, bot: BotMeta): Promise<BotMeta> {
    if (this.bots.has(bot.id)) {
      throw new AppError("VALIDATION", `Bot ${bot.id} 已存在`, 400);
    }
    await this.saveBot(dataDir, bot);
    return bot;
  }

  async patchBot(
    dataDir: string,
    botId: string,
    patch: BotPatch,
  ): Promise<BotMeta> {
    const bot = this.requireBot(botId);
    // null 表示显式清除该字段；undefined 表示不修改。落盘的 BotMeta 不含 null。
    const next: BotMeta = { ...bot };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined) {
        delete next[key as keyof BotMeta];
      } else {
        (next as Record<string, unknown>)[key] = value;
      }
    }
    next.id = botId;
    await this.saveBot(dataDir, next);
    return next;
  }

  async deleteBot(dataDir: string, botId: string): Promise<void> {
    this.requireBot(botId);
    const teamRef = this.botReferencedByTeam(botId);
    if (teamRef) {
      const botName = this.bots.get(botId)?.name ?? botId;
      const teamName = this.teams.get(teamRef)?.name ?? teamRef;
      throw new AppError(
        "REFERENCED",
        `Bot「${botName}」被小队「${teamName}」引用，无法删除。请先编辑该小队移除此 Bot（或更换队长）`,
        409,
      );
    }
    // 校验全部通过后再级联移出频道并删除，保证要么全成功、要么无副作用。
    for (const ch of this.channels) {
      if (ch.botIds.includes(botId)) {
        await this.removeBotFromChannel(dataDir, ch.id, botId);
      }
    }
    this.bots.delete(botId);
    // 删除整个 Bot 数据目录（meta.json、transcript 等），不留空壳
    await rm(dataPath(dataDir, "bots", botId), {
      recursive: true,
      force: true,
    });
  }

  async addBotToChannel(
    dataDir: string,
    channelId: string,
    botId: string,
  ): Promise<Channel> {
    this.requireBot(botId);
    const ch = this.requireChannel(channelId);
    if (ch.botIds.includes(botId)) return ch;
    return this.patchChannel(dataDir, channelId, {
      botIds: [...ch.botIds, botId],
    });
  }

  async removeBotFromChannel(
    dataDir: string,
    channelId: string,
    botId: string,
  ): Promise<Channel> {
    const ch = this.requireChannel(channelId);
    return this.patchChannel(dataDir, channelId, {
      botIds: ch.botIds.filter((id) => id !== botId),
    });
  }

  async saveTeam(dataDir: string, team: TeamMeta): Promise<void> {
    this.requireBot(team.captainBotId);
    for (const id of team.memberBotIds) this.requireBot(id);
    await mkdir(dataPath(dataDir, "teams", team.id), { recursive: true });
    await writeJsonAtomic(dataPath(dataDir, "teams", team.id, "meta.json"), team);
    this.teams.set(team.id, team);
  }

  async createTeam(dataDir: string, team: TeamMeta): Promise<TeamMeta> {
    if (this.teams.has(team.id)) {
      throw new AppError("VALIDATION", `小队 ${team.id} 已存在`, 400);
    }
    await this.saveTeam(dataDir, team);
    return team;
  }

  async patchTeam(
    dataDir: string,
    teamId: string,
    patch: Partial<Omit<TeamMeta, "id">>,
  ): Promise<TeamMeta> {
    const team = this.requireTeam(teamId);
    const next: TeamMeta = { ...team, ...patch, id: teamId };
    await this.saveTeam(dataDir, next);
    return next;
  }

  async deleteTeam(dataDir: string, teamId: string): Promise<void> {
    this.requireTeam(teamId);
    // 级联移出所有频道后删除，保证要么全成功、要么无副作用。
    for (const ch of this.channels) {
      if (ch.teamIds.includes(teamId)) {
        await this.removeTeamFromChannel(dataDir, ch.id, teamId);
      }
    }
    this.teams.delete(teamId);
    // 删除整个小队数据目录
    await rm(dataPath(dataDir, "teams", teamId), {
      recursive: true,
      force: true,
    });
  }

  async addTeamToChannel(
    dataDir: string,
    channelId: string,
    teamId: string,
  ): Promise<Channel> {
    this.requireTeam(teamId);
    const ch = this.requireChannel(channelId);
    if (ch.teamIds.includes(teamId)) return ch;
    return this.patchChannel(dataDir, channelId, {
      teamIds: [...ch.teamIds, teamId],
    });
  }

  async removeTeamFromChannel(
    dataDir: string,
    channelId: string,
    teamId: string,
  ): Promise<Channel> {
    const ch = this.requireChannel(channelId);
    return this.patchChannel(dataDir, channelId, {
      teamIds: ch.teamIds.filter((id) => id !== teamId),
    });
  }
}