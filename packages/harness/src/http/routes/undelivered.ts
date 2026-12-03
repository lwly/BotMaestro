import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

/**
 * undelivered 状态机 REST（TECH §6.1）：查询与同 ref 重试。
 * 仅明确 session-not-found 的消息可重试；断连类（pending）不自动重发。
 */
export function createUndeliveredRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/sessions/:sessionId/undelivered", async (c) => {
    const sessionId = c.req.param("sessionId");
    ctx.registry.requireSession(sessionId);
    return c.json({ sessionId, entries: await ctx.chat.listUndelivered(sessionId) });
  });

  app.post("/sessions/:sessionId/undelivered/:ref/retry", async (c) => {
    const sessionId = c.req.param("sessionId");
    const ref = c.req.param("ref");
    const result = await ctx.chat.retryUndelivered(sessionId, ref);
    return c.json(result);
  });

  return app;
}
