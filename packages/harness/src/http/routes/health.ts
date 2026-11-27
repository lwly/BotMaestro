import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";
import { HARNESS_VERSION } from "../../config.js";
import { openApiDocument } from "../openapi-document.js";

export function createHealthRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/openapi.json", (c) => c.json(openApiDocument));

  app.get("/health", (c) => {
    // 返回缓存探测结果，立即响应；真实探测由 DriverHost 后台刷新（/engines/status 触发）。
    const engines = ctx.driverHost.cachedProbes;
    return c.json({
      ok: true,
      version: HARNESS_VERSION,
      dataDir: ctx.config.dataDir,
      engines,
      // 本次启动执行过 v0.5→v0.6 迁移时透出摘要（UI 首屏中文提示一次）
      lastMigration: ctx.lastMigration,
    });
  });

  return app;
}
