import { z } from "zod";
import { EngineIdSchema } from "./common.js";

/** 持久化于 `~/.botmaestro/settings.json`（用户可编辑项；不含明文密钥）。 */
export const EngineAccountMetaSchema = z.object({
  /** 账号目录名；本机默认账号不落盘（隐含 id="default"，不注入任何变量、不可删）。 */
  id: z.string().min(1).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/),
  engine: EngineIdSchema,
  label: z.string().min(1),
  isDefault: z.boolean().default(false),
});
export type EngineAccountMeta = z.infer<typeof EngineAccountMetaSchema>;

export const UserSettingsSchema = z.object({
  globalCwd: z.string().optional(),
  theme: z.enum(["dark", "light", "system"]).default("dark"),
  enginePaths: z
    .object({
      cursor: z.string().nullable().optional(),
      codex: z.string().nullable().optional(),
      codebuddy: z.string().nullable().optional(),
      deepseek: z.string().nullable().optional(),
      devin: z.string().nullable().optional(),
      claude: z.string().nullable().optional(),
      opencode: z.string().nullable().optional(),
      kiro: z.string().nullable().optional(),
      copilot: z.string().nullable().optional(),
      qoder: z.string().nullable().optional(),
      qodercn: z.string().nullable().optional(),
      grok: z.string().nullable().optional(),
      gemini: z.string().nullable().optional(),
    })
    .optional(),
  maxGlobalActiveTurns: z.number().int().positive().optional(),
  /** 单会话排队轮次上限；与全局并发活跃上限独立。 */
  maxQueuedTurnsPerSession: z.number().int().positive().optional(),
  approvalTimeoutMs: z.number().int().positive().optional(),
  logLevel: z.enum(["debug", "info", "warn", "error"]).optional(),
  /** 云端中转 WSS 地址覆盖（远程指挥）；未设置时用 env/默认 ws://127.0.0.1:8790/ws。 */
  relayUrl: z
    .string()
    .regex(/^wss?:\/\/.+/)
    .optional(),
  /** 引擎多账号元数据（M2-A）；只记 id/engine/label/isDefault，不存任何凭据。 */
  accounts: z.array(EngineAccountMetaSchema).optional(),
});
export type UserSettings = z.infer<typeof UserSettingsSchema>;

/** 引擎 API Key：仅会话内 / 桌面钥匙串；禁止写入 settings.json。dsh 不走这里。 */
export const EngineApiKeysSchema = z.object({
  cursor: z.string().nullable().optional(),
});
export type EngineApiKeys = z.infer<typeof EngineApiKeysSchema>;

/** GET /settings 仅返回是否已配置，永不回传明文。 */
export const EngineSecretsStatusSchema = z.object({
  cursor: z.boolean().optional(),
});
export type EngineSecretsStatus = z.infer<typeof EngineSecretsStatusSchema>;

/**
 * PATCH /settings 体：可含 `engineApiKeys`（写时密钥，内存生效）。
 * 持久化路径仍只接受 UserSettings 字段。
 */
export const UserSettingsPatchSchema = UserSettingsSchema.partial().extend({
  engineApiKeys: EngineApiKeysSchema.optional(),
});
export type UserSettingsPatch = z.infer<typeof UserSettingsPatchSchema>;

export const ApprovalRulesSchema = z.object({
  pathPrefixes: z.array(z.string().min(1)).default([]),
});
export type ApprovalRules = z.infer<typeof ApprovalRulesSchema>;
