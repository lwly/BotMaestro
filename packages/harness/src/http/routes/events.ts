import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

/**
 * transcript 路由：threadId ≡ sessionId，契约不变。
 * 会话 SSE 见 routes/sessions.ts（GET /sessions/:sessionId/events）。
 */
export function createEventRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/transcripts/:threadId", async (c) => {
    const threadId = c.req.param("threadId");
    const lines = await ctx.transcripts.readAll(threadId);
    return c.json({ threadId, lines });
  });

  app.delete("/transcripts/:threadId", async (c) => {
    const threadId = c.req.param("threadId");
    await ctx.transcripts.clear(threadId);
    return c.json({ ok: true, threadId });
  });

  return app;
}
