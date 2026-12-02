import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppContext } from "../../app-context.js";
import { EngineIdSchema } from "@botmaestro/protocol";

const USAGE_STREAM_POLL_MS = 30_000;
const PING_MS = 15_000;

export function createEngineRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/engines/status", async (c) => {
    // 立即返回缓存探测结果，同时后台触发一次真实探测刷新缓存；
    // 前端通过 /health（返回同一份缓存）在数秒内拿到最新状态。
    void ctx.driverHost.refreshProbes().catch(() => undefined);
    return c.json({ engines: ctx.driverHost.cachedProbes });
  });

  /**
   * 聚合用量（TECH v0.7 §1.4）：立即返回缓存，后台触发一次真实刷新；
   * 建议与排序由 UI 侧调用 protocol 纯函数（agentAdvice/rankAgents）生成。
   */
  app.get("/engines/usage", async (c) => {
    void ctx.driverHost.usageAll().catch(() => undefined);
    const cached = ctx.driverHost.cachedUsage;
    return c.json(cached ?? { usages: [], unsupported: [], fetchedAt: 0 });
  });

  /** 强制刷新并等待结果；UI 进用量页时用。 */
  app.post("/engines/usage/refresh", async (c) => {
    const snapshot = await ctx.driverHost.usageAll();
    return c.json(snapshot);
  });

  /** 全局用量通知流（usage.updated 不进会话 transcript）。 */
  app.get("/engines/usage/stream", async (c) => {
    return streamSSE(c, async (stream) => {
      let lastFetchedAt = -1;
      const push = async (): Promise<void> => {
        const cached = ctx.driverHost.cachedUsage;
        if (cached && cached.fetchedAt !== lastFetchedAt) {
          lastFetchedAt = cached.fetchedAt;
          await stream.writeSSE({
            event: "usage.updated",
            data: JSON.stringify({
              type: "usage.updated" as const,
              usages: cached.usages,
              unsupported: cached.unsupported,
              fetchedAt: cached.fetchedAt,
            }),
          });
        }
      };
      const unsub = ctx.driverHost.onUsageUpdated(() => {
        void push();
      });
      // 订阅时先触发一次刷新，让首屏即有数据。
      void ctx.driverHost.usageAll().catch(() => undefined);
      await push();
      const poll = setInterval(() => void push(), USAGE_STREAM_POLL_MS);
      const ping = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: "{}" });
      }, PING_MS);
      try {
        await new Promise<void>((resolve) => {
          c.req.raw.signal.addEventListener("abort", () => {
            clearInterval(poll);
            clearInterval(ping);
            unsub();
            resolve();
          });
        });
      } finally {
        clearInterval(poll);
        clearInterval(ping);
        unsub();
      }
    });
  });

  /** 指定引擎的可用模型列表；引擎不支持时返回 supported=false。 */
  app.get("/engines/:engineId/models", async (c) => {
    const parsed = EngineIdSchema.safeParse(c.req.param("engineId"));
    if (!parsed.success) {
      return c.json({ error: { message: `未知引擎：${c.req.param("engineId")}` } }, 400);
    }
    const catalog = await ctx.driverHost.listModels(parsed.data);
    return c.json(catalog);
  });

  return app;
}