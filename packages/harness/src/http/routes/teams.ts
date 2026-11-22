import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createTeamRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/teams", (c) => c.json({ teams: ctx.teams.list() }));

  app.post("/teams", async (c) => {
    try {
      const team = await ctx.teams.create(await c.req.json());
      return c.json(team, 201);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "小队数据无效", 400);
      }
      throw err;
    }
  });

  app.get("/teams/:teamId", (c) => c.json(ctx.teams.get(c.req.param("teamId"))));

  app.patch("/teams/:teamId", async (c) => {
    try {
      const team = await ctx.teams.patch(
        c.req.param("teamId"),
        await c.req.json(),
      );
      return c.json(team);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "小队数据无效", 400);
      }
      throw err;
    }
  });

  app.delete("/teams/:teamId", async (c) => {
    await ctx.teams.delete(c.req.param("teamId"));
    return c.json({ ok: true });
  });

  app.post("/channels/:channelId/teams/:teamId", async (c) => {
    const channel = await ctx.registry.addTeamToChannel(
      ctx.config.dataDir,
      c.req.param("channelId"),
      c.req.param("teamId"),
    );
    return c.json(channel);
  });

  app.delete("/channels/:channelId/teams/:teamId", async (c) => {
    const channel = await ctx.registry.removeTeamFromChannel(
      ctx.config.dataDir,
      c.req.param("channelId"),
      c.req.param("teamId"),
    );
    return c.json(channel);
  });

  return app;
}