import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppContext } from "../app-context.js";
import { errorHandler } from "./middleware/error-handler.js";
import { mountStaticUi } from "./middleware/static-ui.js";
import { createApprovalRoutes } from "./routes/approvals.js";
import { createEngineRoutes } from "./routes/engines.js";
import { createEventRoutes } from "./routes/events.js";
import { createHealthRoutes } from "./routes/health.js";
import { createMessageRoutes } from "./routes/messages.js";
import { createTurnRoutes } from "./routes/turns.js";

export function createApp(ctx: AppContext): Hono {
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

  app.route("/", createHealthRoutes(ctx.config, ctx.driverHost));
  app.route("/", createEngineRoutes(ctx));
  app.route("/", createMessageRoutes(ctx));
  app.route("/", createEventRoutes(ctx));
  app.route("/", createTurnRoutes(ctx));
  app.route("/", createApprovalRoutes(ctx));

  mountStaticUi(app, ctx.config);

  return app;
}