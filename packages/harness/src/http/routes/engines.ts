import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

export function createEngineRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/engines/status", async (c) => {
    const engines = await ctx.driverHost.probeAll();
    return c.json({ engines });
  });

  return app;
}