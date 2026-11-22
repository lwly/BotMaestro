import { z } from "zod";

/** 持久化于 `~/.botmaestro/settings.json`（用户可编辑项）。 */
export const UserSettingsSchema = z.object({
  globalCwd: z.string().optional(),
  theme: z.enum(["dark", "light", "system"]).default("dark"),
  enginePaths: z
    .object({
      cursor: z.string().nullable().optional(),
      codex: z.string().nullable().optional(),
      codebuddy: z.string().nullable().optional(),
    })
    .optional(),
  maxGlobalActiveTurns: z.number().int().positive().optional(),
  approvalTimeoutMs: z.number().int().positive().optional(),
  logLevel: z.enum(["debug", "info", "warn", "error"]).optional(),
});
export type UserSettings = z.infer<typeof UserSettingsSchema>;

export const UserSettingsPatchSchema = UserSettingsSchema.partial();
export type UserSettingsPatch = z.infer<typeof UserSettingsPatchSchema>;

export const ApprovalRulesSchema = z.object({
  pathPrefixes: z.array(z.string().min(1)).default([]),
});
export type ApprovalRules = z.infer<typeof ApprovalRulesSchema>;