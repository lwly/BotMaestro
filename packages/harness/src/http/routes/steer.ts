import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

/** steering 入口（TECH §7）：POST /sessions/:id/steer，三级退化在 chat-service 内裁决。 */
export function createSteerRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.post("/sessions/:sessionId/steer", async (c) => {
    const sessionId = c.req.param("sessionId");
    const body = await c.req.json().catch(() => null);
    const result = await ctx.chat.steer(sessionId, body ?? {});
    return c.json(result);
  });

  return app;
}
