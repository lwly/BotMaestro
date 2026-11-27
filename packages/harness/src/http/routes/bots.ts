import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createBotRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/bots", (c) => c.json({ bots: ctx.bots.list() }));

  app.post("/bots", async (c) => {
    try {
      const bot = await ctx.bots.create(await c.req.json());
      return c.json(bot, 201);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "Bot 数据无效", 400);
      }
      throw err;
    }
  });

  app.get("/bots/:botId", (c) => c.json(ctx.bots.get(c.req.param("botId"))));

  app.get("/bots/:botId/impact", (c) =>
    c.json(ctx.bots.impact(c.req.param("botId"))),
  );

  app.patch("/bots/:botId", async (c) => {
    try {
      const bot = await ctx.bots.patch(
        c.req.param("botId"),
        await c.req.json(),
      );
      return c.json(bot);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "Bot 数据无效", 400);
      }
      throw err;
    }
  });

  app.delete("/bots/:botId", async (c) => {
    await ctx.bots.delete(c.req.param("botId"));
    return c.json({ ok: true });
  });

  return app;
}