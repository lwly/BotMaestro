import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

export function createTurnRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.post("/turns/:turnId/interrupt", async (c) => {
    const { threadId } = await ctx.turns.interruptTurn(c.req.param("turnId"));
    if (threadId.startsWith("team:")) {
      ctx.orchestrator.abortThread(threadId);
    }
    return c.json({ ok: true, threadId });
  });

  return app;
}