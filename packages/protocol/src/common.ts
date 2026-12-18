import { z } from "zod";

export const ProtocolVersion = 1 as const;

export const EngineIdSchema = z.enum([
  "cursor",
  "codex",
  "codebuddy",
  "deepseek",
  "devin",
  "claude",
  "opencode",
  "kiro",
  "copilot",
  "qoder",
  "qodercn",
  "grok",
  "gemini",
]);
export type EngineId = z.infer<typeof EngineIdSchema>;

export const ImageAttachmentSchema = z.object({
  mime: z.string().min(1),
  base64: z.string().min(1),
});
export type ImageAttachment = z.infer<typeof ImageAttachmentSchema>;