import { Hono } from "hono";
import { SESSION_ID_RE } from "@botmaestro/protocol";
import type { AppContext } from "../../app-context.js";

/**
 * transcript 路由：threadId ≡ sessionId，契约不变。
 * 会话 SSE 见 routes/sessions.ts（GET /sessions/:sessionId/events）。
 */
export function createEventRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  // Hono 对路径参数做百分号解码，%2F/%2E 还原后 threadId 直接拼接文件路径，
  // 不校验即可越出数据目录读写任意 *.ndjson（DELETE 需 token 但危害仍在）。
  const requireValidThreadId = (c: {
    req: { param: (k: string) => string };
  }): string | null => {
    const threadId = c.req.param("threadId");
    return SESSION_ID_RE.test(threadId) ? threadId : null;
  };

  app.get("/transcripts/:threadId", async (c) => {
    const threadId = requireValidThreadId(c);
    if (!threadId) {
      return c.json({ code: "VALIDATION", message: "非法 threadId" }, 400);
    }
    const lines = await ctx.transcripts.readAll(threadId);
    return c.json({ threadId, lines });
  });

  app.delete("/transcripts/:threadId", async (c) => {
    const threadId = requireValidThreadId(c);
    if (!threadId) {
      return c.json({ code: "VALIDATION", message: "非法 threadId" }, 400);
    }
    await ctx.transcripts.clear(threadId);
    return c.json({ ok: true, threadId });
  });

  return app;
}
