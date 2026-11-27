import { Hono } from "hono";
import type { HarnessConfig } from "../../config.js";
import type { DriverHost } from "../../runtime/driver-host.js";
import { HARNESS_VERSION } from "../../config.js";
import { openApiDocument } from "../openapi-document.js";

export function createHealthRoutes(
  config: HarnessConfig,
  driverHost: DriverHost,
): Hono {
  const app = new Hono();

  app.get("/openapi.json", (c) => c.json(openApiDocument));

  app.get("/health", async (c) => {
    // 返回缓存探测结果，立即响应；真实探测由 DriverHost 后台刷新（/engines/status 触发）。
    const engines = driverHost.cachedProbes;
    return c.json({
      ok: true,
      version: HARNESS_VERSION,
      dataDir: config.dataDir,
      engines,
    });
  });

  return app;
}