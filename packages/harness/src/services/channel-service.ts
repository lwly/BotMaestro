import {
  ChannelCreateSchema,
  ChannelPatchSchema,
  botThreadId,
  teamThreadId,
  type ChannelRoster,
} from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import { threadPreview } from "../persistence/thread-preview.js";

export class ChannelService {
  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
    private readonly transcripts: TranscriptStore,
  ) {}

  list() {
    return this.registry.listChannels();
  }

  get(channelId: string) {
    return this.registry.requireChannel(channelId);
  }

  async create(body: unknown) {
    const channel = ChannelCreateSchema.parse(body);
    return this.registry.createChannel(this.dataDir, channel);
  }

  async patch(channelId: string, body: unknown) {
    const patch = ChannelPatchSchema.parse(body);
    return this.registry.patchChannel(this.dataDir, channelId, patch);
  }

  async delete(channelId: string) {
    await this.registry.deleteChannel(this.dataDir, channelId);
  }

  async roster(channelId: string): Promise<ChannelRoster> {
    const channel = this.registry.requireChannel(channelId);
    const bots = [];
    for (const botId of channel.botIds) {
      const bot = this.registry.getBot(botId);
      if (!bot) continue;
      const threadId = botThreadId(channelId, botId);
      const preview = await threadPreview(this.transcripts, threadId);
      bots.push({
        bot,
        threadId,
        preview,
        unread: 0,
        pinned: false,
        approvalPending: false,
      });
    }
    const teams = [];
    for (const teamId of channel.teamIds) {
      const team = this.registry.getTeam(teamId);
      if (!team) continue;
      const threadId = teamThreadId(channelId, teamId);
      const preview = await threadPreview(this.transcripts, threadId);
      teams.push({
        team,
        threadId,
        preview,
        unread: 0,
        pinned: false,
        approvalPending: false,
      });
    }
    return { channelId, channel, bots, teams };
  }
}