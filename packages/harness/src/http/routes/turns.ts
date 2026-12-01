import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

export function createTurnRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.post("/turns/:turnId/interrupt", async (c) => {
    const { threadId } = await ctx.chat.interruptTurn(c.req.param("turnId"));
    return c.json({ ok: true, threadId });
  });

  return app;
}