import { z } from "zod";

/** Captain output: ```botmaestro-assignments fenced block (M2). */
export const TeamAssignmentEntrySchema = z.object({
  memberBotId: z.string().min(1),
  brief: z.string().min(1),
});

export const TeamAssignmentsBlockSchema = z.object({
  version: z.literal(1),
  assignments: z.array(TeamAssignmentEntrySchema),
  summarize: z.boolean().optional(),
});
export type TeamAssignmentsBlock = z.infer<typeof TeamAssignmentsBlockSchema>;

const FENCE_RE =
  /```botmaestro-assignments\s*\n([\s\S]*?)\n```/m;

export function parseAssignmentsFromCaptainText(
  text: string,
): TeamAssignmentsBlock | null {
  const match = FENCE_RE.exec(text);
  if (!match?.[1]) return null;
  try {
    const json = JSON.parse(match[1]) as unknown;
    return TeamAssignmentsBlockSchema.parse(json);
  } catch {
    return null;
  }
}