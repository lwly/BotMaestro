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

/** 一次性迁移（v0.5 → v0.6）摘要；由 /health.lastMigration 透出。 */
export const MigrationSummarySchema = z.object({
  migratedAt: z.string(),
  projectCount: z.number().int().nonnegative(),
  sessionCount: z.number().int().nonnegative(),
});
export type MigrationSummary = z.infer<typeof MigrationSummarySchema>;

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
  dataDir: z.string(),
  engines: z.array(ProbeResultSchema),
  /** 仅在本次启动执行过 v0.5→v0.6 迁移时返回；未迁移为 null。 */
  lastMigration: MigrationSummarySchema.nullable().optional(),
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

/** 项目（原 Channel；移除 botIds/teamIds 阵容字段）。字段名 sharedPrompt/cwd 不变，仅 UI 文案改为「项目指令」。 */
export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sharedPrompt: z.string().optional(),
  cwd: z.string().optional(),
});
export type Project = z.infer<typeof ProjectSchema>;

/** 会话对话对象类型：一会话一对象（OQ-N2）。 */
export const TargetTypeSchema = z.enum(["bot", "team"]);
export type TargetType = z.infer<typeof TargetTypeSchema>;

/** 聊天会话（一级实体，取代 Thread）；id 即 threadId，禁含 `:`。 */
export const SessionMetaSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  targetType: TargetTypeSchema,
  targetId: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string(),
  pinned: z.boolean().default(false),
  /** P1 生效，字段先行。 */
  archived: z.boolean().default(false),
  /** 会话级工作目录覆盖；缺省回落 project.cwd → bot.cwd → process.cwd()。 */
  cwd: z.string().optional(),
  /** 会话级附加指令；追加在 system 提示末尾。 */
  extraPrompt: z.string().optional(),
});
export type SessionMeta = z.infer<typeof SessionMetaSchema>;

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
