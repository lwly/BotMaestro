import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";
import { EngineIdSchema } from "@botmaestro/protocol";

export function createEngineRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/engines/status", async (c) => {
    // 立即返回缓存探测结果，同时后台触发一次真实探测刷新缓存；
    // 前端通过 /health（返回同一份缓存）在数秒内拿到最新状态。
    void ctx.driverHost.refreshProbes().catch(() => undefined);
    return c.json({ engines: ctx.driverHost.cachedProbes });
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