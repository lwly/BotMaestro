import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createSettingsRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/settings", async (c) => {
    const settings = await ctx.settings.getEffective();
    const rules = ctx.settings.getApprovalRules();
    return c.json({ settings, approvalRules: rules });
  });

  app.patch("/settings", async (c) => {
    try {
      const settings = await ctx.settings.patch(await c.req.json());
      return c.json({ settings });
    } catch (err) {
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "设置项无效", 400);
      }
      throw err;
    }
  });

  return app;
}