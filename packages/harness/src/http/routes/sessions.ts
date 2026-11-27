import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

const PING_MS = 15_000;

export function createSessionRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/sessions/:sessionId", async (c) => {
    const summary = await ctx.sessions.get(c.req.param("sessionId"));
    return c.json(summary);
  });

  app.patch("/sessions/:sessionId", async (c) => {
    try {
      const session = await ctx.sessions.patch(
        c.req.param("sessionId"),
        await c.req.json(),
      );
      return c.json(session);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "会话数据无效", 400);
      }
      throw err;
    }
  });

  app.delete("/sessions/:sessionId", async (c) => {
    await ctx.sessions.delete(c.req.param("sessionId"));
    return c.json({ ok: true });
  });

  app.post("/sessions/:sessionId/messages", async (c) => {
    try {
      const result = await ctx.chat.sendMessage(
        c.req.param("sessionId"),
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

  app.get("/sessions/:sessionId/events", async (c) => {
    const sessionId = c.req.param("sessionId");
    // 校验会话存在（threadId ≡ sessionId）
    ctx.registry.requireSession(sessionId);
    const since = c.req.query("since");

    const replay = await ctx.transcripts.readRuntimeSince(sessionId, since);
    ctx.hub.hydrateSeqFromStore(
      sessionId,
      replay.map((r) => ({ sseId: r.sseId })),
    );

    return streamSSE(c, async (stream) => {
      for (const row of replay) {
        const data = JSON.stringify(row.event);
        await stream.writeSSE({
          event: "runtime",
          id: row.sseId,
          data,
        });
      }

      const unsub = ctx.hub.subscribe(sessionId, async (ev) => {
        const { sseId, ...payload } = ev;
        await stream.writeSSE({
          event: "runtime",
          id: sseId,
          data: JSON.stringify(payload),
        });
      });

      const ping = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: "{}" });
      }, PING_MS);

      await new Promise<void>((resolve) => {
        c.req.raw.signal.addEventListener("abort", () => {
          clearInterval(ping);
          unsub();
          resolve();
        });
      });
    });
  });

  return app;
}
