import { z } from "zod";
import { EngineIdSchema, ImageAttachmentSchema } from "./common.js";
import { ApprovalDecisionSchema } from "./events.js";

export { ApprovalDecisionSchema };

export const ProbeResultSchema = z.object({
  engine: EngineIdSchema,
  installed: z.boolean(),
  version: z.string().nullable(),
  loggedIn: z.boolean().nullable(),
  detail: z.string().optional(),
});
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

/** 引擎可用模型目录；models 为 null 表示引擎无法提供列表（UI 退回手输）。 */
export const ModelCatalogSchema = z.object({
  engine: EngineIdSchema,
  supported: z.boolean(),
  models: z.array(z.string()).nullable(),
  detail: z.string().optional(),
});
export type ModelCatalog = z.infer<typeof ModelCatalogSchema>;

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
  dataDir: z.string(),
  engines: z.array(ProbeResultSchema),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const SendMessageRequestSchema = z.object({
  text: z.string().min(1).max(1_048_576),
  images: z.array(ImageAttachmentSchema).max(6).optional(),
});
export type SendMessageRequest = z.infer<typeof SendMessageRequestSchema>;

export const SendMessageResponseSchema = z.object({
  turnId: z.string(),
  threadId: z.string(),
  status: z.literal("started"),
});
export type SendMessageResponse = z.infer<typeof SendMessageResponseSchema>;

export const ApprovalRequestSchema = z.object({
  decision: ApprovalDecisionSchema,
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const ChannelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sharedPrompt: z.string().optional(),
  cwd: z.string().optional(),
  botIds: z.array(z.string()),
  teamIds: z.array(z.string()),
});
export type Channel = z.infer<typeof ChannelSchema>;

export const BotMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  engine: EngineIdSchema,
  model: z.string().optional(),
  prompt: z.string().optional(),
  cwd: z.string().optional(),
  avatar: z.string().optional(),
});
export type BotMeta = z.infer<typeof BotMetaSchema>;

export const TeamMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  captainBotId: z.string().min(1),
  memberBotIds: z.array(z.string().min(1)),
});
export type TeamMeta = z.infer<typeof TeamMetaSchema>;

export const SettingsSchema = z.object({
  host: z.string().default("127.0.0.1"),
  port: z.number().int().positive().default(8799),
  dataDir: z.string().optional(),
  maxGlobalActiveTurns: z.number().int().positive().default(8),
  approvalTimeoutMs: z.number().int().positive().default(300_000),
  enginePaths: z
    .object({
      cursor: z.string().nullable().optional(),
      codex: z.string().nullable().optional(),
      codebuddy: z.string().nullable().optional(),
    })
    .optional(),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
  serveUi: z.boolean().default(true),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const TranscriptRuntimeLineSchema = z.object({
  kind: z.literal("runtime"),
  sseId: z.string(),
  event: z.unknown(),
});

export const TranscriptMessageLineSchema = z.object({
  kind: z.literal("message"),
  role: z.enum(["user", "assistant", "system"]),
  text: z.string(),
  ts: z.string(),
  /** 用户消息可携带图片附件（base64），回放时用于渲染。 */
  images: z.array(ImageAttachmentSchema).max(6).optional(),
});