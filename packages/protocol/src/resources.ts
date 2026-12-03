import { z } from "zod";
import {
  BotMetaSchema,
  McpServerSchema,
  ProjectSchema,
  SessionMetaSchema,
  TargetTypeSchema,
  TeamMetaSchema,
} from "./api.js";

// ── Project（原 Channel CRUD） ─────────────────────────────────────────

export const ProjectCreateSchema = ProjectSchema;
export type ProjectCreate = z.infer<typeof ProjectCreateSchema>;

export const ProjectPatchSchema = ProjectSchema.partial().omit({ id: true });
export type ProjectPatch = z.infer<typeof ProjectPatchSchema>;

/** 项目列表响应（对齐 `/bots`、`/teams` 的包裹风格）。 */
export const ProjectListSchema = z.object({
  projects: z.array(ProjectSchema),
});
export type ProjectList = z.infer<typeof ProjectListSchema>;

// ── Session（聊天会话 CRUD） ───────────────────────────────────────────

/** 新建会话：projectId 由路径参数提供（body 内可缺省）；name 缺省服务端取对象名。 */
export const SessionCreateSchema = SessionMetaSchema.omit({
  id: true,
  createdAt: true,
  pinned: true,
  archived: true,
}).extend({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
});
export type SessionCreate = z.infer<typeof SessionCreateSchema>;

/**
 * 会话 PATCH：cwd/extraPrompt 允许显式传 null，语义为「清除该字段」；
 * 缺省（undefined）则保持原值不动（对齐 BotPatchSchema 约定）。
 * M5-1：targetId 允许更换对话对象（registry 校验对象存在）；
 * taskHostOf 允许维护宿主标记（显式 null 为清除）。
 */
export const SessionPatchSchema = z.object({
  name: z.string().min(1).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  cwd: z.string().nullish(),
  extraPrompt: z.string().nullish(),
  targetId: z.string().min(1).nullish(),
  taskHostOf: z.string().min(1).nullish(),
});
export type SessionPatch = z.infer<typeof SessionPatchSchema>;

/** 会话列表项（取代 ChannelRoster 的 bots/teams 分区）：target 按 targetType 内联，UI 免二次查。 */
export const SessionSummarySchema = z.object({
  session: SessionMetaSchema,
  target: z.union([BotMetaSchema, TeamMetaSchema]),
  preview: z.string().nullable(),
  unread: z.number().int().nonnegative(),
  approvalPending: z.boolean(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

/** 项目会话列表响应。 */
export const ProjectSessionListSchema = z.object({
  projectId: z.string(),
  sessions: z.array(SessionSummarySchema),
});
export type ProjectSessionList = z.infer<typeof ProjectSessionListSchema>;

// ── 删除 Bot/小队前的二次确认数据（OQ-N9） ─────────────────────────────

export const TargetImpactSchema = z.object({
  targetType: TargetTypeSchema,
  targetId: z.string(),
  sessionCount: z.number().int().nonnegative(),
});
export type TargetImpact = z.infer<typeof TargetImpactSchema>;

// ── Bot / Team（全局资源，CRUD 不变） ─────────────────────────────────

export const SkillCreateSchema = z.object({
  path: z.string().min(1),
});
export type SkillCreate = z.infer<typeof SkillCreateSchema>;

export const McpServerCreateSchema = McpServerSchema;
export type McpServerCreate = z.infer<typeof McpServerCreateSchema>;

export const McpServerPatchSchema = McpServerSchema.partial().omit({ id: true });
export type McpServerPatch = z.infer<typeof McpServerPatchSchema>;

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

export const TeamCreateSchema = TeamMetaSchema;
export type TeamCreate = z.infer<typeof TeamCreateSchema>;

export const TeamPatchSchema = TeamMetaSchema.partial().omit({ id: true });
export type TeamPatch = z.infer<typeof TeamPatchSchema>;
