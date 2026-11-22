import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createMessageRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.post("/channels/:channelId/bots/:botId/messages", async (c) => {
    try {
      const result = await ctx.chat.sendBotMessage(
        c.req.param("channelId"),
        c.req.param("botId"),
        await c.req.json(),
      );
      return c.json(result, 202);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "请求体无效", 400);
      }
      throw err;
    }
  });

  app.post("/channels/:channelId/teams/:teamId/messages", async (c) => {
    try {
      const result = await ctx.chat.sendTeamMessage(
        c.req.param("channelId"),
        c.req.param("teamId"),
        await c.req.json(),
      );
      return c.json(result, 202);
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