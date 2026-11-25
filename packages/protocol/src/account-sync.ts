import { z } from "zod";

/** OQ-9：邮箱+密码；验证码字段可选占位，OAuth/手机后续。 */
export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  /** 邮箱验证码占位；未启用验证码时可省略。 */
  code: z.string().min(4).max(12).optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const RegisterRequestSchema = LoginRequestSchema.extend({
  displayName: z.string().min(1).max(64).optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const SessionSchema = z.object({
  userId: z.string().min(1),
  email: z.string().email(),
  displayName: z.string().optional(),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  /** ISO-8601；客户端据此刷新。 */
  expiresAt: z.string().datetime({ offset: true }),
});
export type Session = z.infer<typeof SessionSchema>;

export const SessionStatusSchema = z.object({
  authenticated: z.boolean(),
  session: SessionSchema.nullable(),
});
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

/** 用 refresh token 换发新会话（access + refresh 轮换）。 */
export const RefreshRequestSchema = z.object({
  refreshToken: z.string().min(1),
});
export type RefreshRequest = z.infer<typeof RefreshRequestSchema>;

/** transcript 同步范围（OQ-11 客户端加密另见 SyncPolicy.clientEncryptTranscript）。 */
export const TranscriptSyncModeSchema = z.enum(["off", "selected", "all"]);
export type TranscriptSyncMode = z.infer<typeof TranscriptSyncModeSchema>;

export const SyncPolicySchema = z.object({
  /** 暂停后不再推拉；本机对话不受影响。 */
  paused: z.boolean().default(false),
  /** 元数据（频道 / Bot / 小队 / thread 索引）默认同步。 */
  syncWorkspaceMeta: z.boolean().default(true),
  transcript: TranscriptSyncModeSchema.default("off"),
  /**
   * transcript 可选客户端加密后上传；**默认关闭**（OQ-11）。
   * 开启时仅密文上云，密钥本机保管。
   */
  clientEncryptTranscript: z.boolean().default(false),
});
export type SyncPolicy = z.infer<typeof SyncPolicySchema>;

export const SyncPolicyPatchSchema = SyncPolicySchema.partial();
export type SyncPolicyPatch = z.infer<typeof SyncPolicyPatchSchema>;

export const SyncPhaseSchema = z.enum([
  "idle",
  "syncing",
  "error",
  "paused",
  "logged_out",
]);
export type SyncPhase = z.infer<typeof SyncPhaseSchema>;

export const SyncStatusSchema = z.object({
  phase: SyncPhaseSchema,
  /** ISO-8601；从未同步则为 null。 */
  lastSyncedAt: z.string().datetime({ offset: true }).nullable(),
  lastError: z.string().nullable(),
  policy: SyncPolicySchema,
  /** 后端标识：mock/local 或 remote baseUrl 摘要，便于诊断。 */
  backend: z
    .object({
      mode: z.enum(["mock", "remote"]),
      baseUrl: z.string().optional(),
    })
    .optional(),
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

export const SyncRunRequestSchema = z.object({
  /** 仅推 / 仅拉 / 双向；默认双向。 */
  direction: z.enum(["push", "pull", "both"]).default("both"),
});
export type SyncRunRequest = z.infer<typeof SyncRunRequestSchema>;

export const SyncRunResponseSchema = z.object({
  accepted: z.literal(true),
  phase: SyncPhaseSchema,
});
export type SyncRunResponse = z.infer<typeof SyncRunResponseSchema>;

export const DeleteCloudDataRequestSchema = z.object({
  /** 删除云端后是否保留本机 Workspace；默认 true。 */
  keepLocal: z.boolean().default(true),
});
export type DeleteCloudDataRequest = z.infer<typeof DeleteCloudDataRequestSchema>;

export const DeleteCloudDataResponseSchema = z.object({
  deleted: z.literal(true),
  keepLocal: z.boolean(),
});
export type DeleteCloudDataResponse = z.infer<
  typeof DeleteCloudDataResponseSchema
>;
