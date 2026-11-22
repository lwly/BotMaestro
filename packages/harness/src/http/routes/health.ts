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
    const engines = await driverHost.probeAll();
    return c.json({
      ok: true,
      version: HARNESS_VERSION,
      dataDir: config.dataDir,
      engines,
    });
  });

  return app;
}