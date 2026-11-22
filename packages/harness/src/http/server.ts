import { Hono } from "hono";
import { cors } from "hono/cors";
import type { HarnessConfig } from "../config.js";
import type { DriverHost } from "../runtime/driver-host.js";
import { errorHandler } from "./middleware/error-handler.js";
import { createHealthRoutes } from "./routes/health.js";

export function createApp(
  config: HarnessConfig,
  driverHost: DriverHost,
): Hono {
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (!origin) return "*";
        try {
          const url = new URL(origin);
          if (url.hostname === "127.0.0.1" || url.hostname === "localhost") {
            return origin;
          }
        } catch {
          /* ignore */
        }
        return "";
      },
    }),
  );

  app.onError((err, c) => errorHandler(err, c));

  app.route("/", createHealthRoutes(config, driverHost));

  return app;
}