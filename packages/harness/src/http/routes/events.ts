import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { botThreadId, teamThreadId } from "@botmaestro/protocol";
import type { AppContext } from "../../app-context.js";

const PING_MS = 15_000;

export function createEventRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/channels/:channelId/bots/:botId/events", async (c) => {
    const channelId = c.req.param("channelId");
    const botId = c.req.param("botId");
    ctx.registry.assertBotOnChannel(channelId, botId);
    const threadId = botThreadId(channelId, botId);
    const since = c.req.query("since");

    const replay = await ctx.transcripts.readRuntimeSince(threadId, since);
    ctx.hub.hydrateSeqFromStore(
      threadId,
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

      const unsub = ctx.hub.subscribe(threadId, async (ev) => {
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

  app.get("/channels/:channelId/teams/:teamId/events", async (c) => {
    const channelId = c.req.param("channelId");
    const teamId = c.req.param("teamId");
    ctx.registry.assertTeamOnChannel(channelId, teamId);
    const threadId = teamThreadId(channelId, teamId);
    const since = c.req.query("since");

    const replay = await ctx.transcripts.readRuntimeSince(threadId, since);
    ctx.hub.hydrateSeqFromStore(
      threadId,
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

      const unsub = ctx.hub.subscribe(threadId, async (ev) => {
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