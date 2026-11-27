import { z } from "zod";
import { BotMetaSchema, ChannelSchema, TeamMetaSchema } from "./api.js";
import { botThreadId, teamThreadId } from "./ids.js";

export const ChannelCreateSchema = ChannelSchema;
export type ChannelCreate = z.infer<typeof ChannelCreateSchema>;

export const ChannelPatchSchema = ChannelSchema.partial().omit({ id: true });
export type ChannelPatch = z.infer<typeof ChannelPatchSchema>;

export const BotCreateSchema = BotMetaSchema;
export type BotCreate = z.infer<typeof BotCreateSchema>;

/**
 * Bot PATCH：model/prompt/avatar 允许显式传 null，语义为「清除该字段」；
 * 缺省（undefined）则保持原值不动。
 */
export const BotPatchSchema = BotMetaSchema.partial()
  .omit({ id: true })
  .extend({
    model: z.string().nullish(),
    prompt: z.string().nullish(),
    avatar: z.string().nullish(),
  });
export type BotPatch = z.infer<typeof BotPatchSchema>;

export const RosterBotEntrySchema = z.object({
  bot: BotMetaSchema,
  threadId: z.string(),
  preview: z.string().nullable(),
  unread: z.number().int().nonnegative(),
  pinned: z.boolean(),
  approvalPending: z.boolean(),
});
export type RosterBotEntry = z.infer<typeof RosterBotEntrySchema>;

export const RosterTeamEntrySchema = z.object({
  team: TeamMetaSchema,
  threadId: z.string(),
  preview: z.string().nullable(),
  unread: z.number().int().nonnegative(),
  pinned: z.boolean(),
  approvalPending: z.boolean(),
});
export type RosterTeamEntry = z.infer<typeof RosterTeamEntrySchema>;

export const ChannelRosterSchema = z.object({
  channelId: z.string(),
  channel: ChannelSchema,
  bots: z.array(RosterBotEntrySchema),
  teams: z.array(RosterTeamEntrySchema),
});
export type ChannelRoster = z.infer<typeof ChannelRosterSchema>;

export const TeamCreateSchema = TeamMetaSchema;
export type TeamCreate = z.infer<typeof TeamCreateSchema>;

export const TeamPatchSchema = TeamMetaSchema.partial().omit({ id: true });
export type TeamPatch = z.infer<typeof TeamPatchSchema>;

export function rosterThreadId(channelId: string, botId: string): string {
  return botThreadId(channelId, botId);
}

export function rosterTeamThreadId(channelId: string, teamId: string): string {
  return teamThreadId(channelId, teamId);
}