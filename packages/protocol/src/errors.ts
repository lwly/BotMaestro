import { z } from "zod";

/** Application error codes returned in HTTP JSON bodies. */
export const AppErrorCodeSchema = z.enum([
  "NOT_FOUND",
  "VALIDATION",
  "THREAD_BUSY",
  "ENGINE_UNAVAILABLE",
  "REFERENCED",
  "LAST_PROJECT",
  "TOO_MANY_TURNS",
  "UNAUTHORIZED",
  "CONFLICT",
  "MOBILE_DENIED",
  "INTERNAL",
]);
export type AppErrorCode = z.infer<typeof AppErrorCodeSchema>;

export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: AppErrorCodeSchema,
    message: z.string(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;
