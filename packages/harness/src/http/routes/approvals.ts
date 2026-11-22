import { Hono } from "hono";
import { ApprovalRequestSchema } from "@botmaestro/protocol";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createApprovalRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.post("/approvals/:approvalId", async (c) => {
    try {
      const body = ApprovalRequestSchema.parse(await c.req.json());
      await ctx.broker.resolve(c.req.param("approvalId"), body.decision);
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "请求体无效", 400);
      }
      throw err;
    }
  });

  return app;
}