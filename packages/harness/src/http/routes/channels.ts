import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createChannelRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/channels", (c) => c.json({ channels: ctx.channels.list() }));

  app.post("/channels", async (c) => {
    try {
      const channel = await ctx.channels.create(await c.req.json());
      return c.json(channel, 201);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "频道数据无效", 400);
      }
      throw err;
    }
  });

  app.get("/channels/:channelId", (c) => {
    const channel = ctx.channels.get(c.req.param("channelId"));
    return c.json(channel);
  });

  app.get("/channels/:channelId/roster", async (c) => {
    const roster = await ctx.channels.roster(c.req.param("channelId"));
    return c.json(roster);
  });

  app.patch("/channels/:channelId", async (c) => {
    try {
      const channel = await ctx.channels.patch(
        c.req.param("channelId"),
        await c.req.json(),
      );
      return c.json(channel);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "频道数据无效", 400);
      }
      throw err;
    }
  });

  app.delete("/channels/:channelId", async (c) => {
    await ctx.channels.delete(c.req.param("channelId"));
    return c.json({ ok: true });
  });

  app.post("/channels/:channelId/bots/:botId", async (c) => {
    const channel = await ctx.registry.addBotToChannel(
      ctx.config.dataDir,
      c.req.param("channelId"),
      c.req.param("botId"),
    );
    return c.json(channel);
  });

  app.delete("/channels/:channelId/bots/:botId", async (c) => {
    const channel = await ctx.registry.removeBotFromChannel(
      ctx.config.dataDir,
      c.req.param("channelId"),
      c.req.param("botId"),
    );
    return c.json(channel);
  });

  return app;
}