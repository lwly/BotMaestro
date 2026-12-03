import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppContext } from "../app-context.js";
import { errorHandler } from "./middleware/error-handler.js";
import { localGuard } from "./middleware/local-guard.js";
import { mountStaticUi } from "./middleware/static-ui.js";
import { createAccountRoutes } from "./routes/account.js";
import { createBotRoutes } from "./routes/bots.js";
import { createCapabilityRoutes } from "./routes/capabilities.js";
import { createTeamRoutes } from "./routes/teams.js";
import { createProjectRoutes } from "./routes/projects.js";
import { createSessionRoutes } from "./routes/sessions.js";
import { createApprovalRoutes } from "./routes/approvals.js";
import { createEngineRoutes } from "./routes/engines.js";
import { createEventRoutes } from "./routes/events.js";
import { createHealthRoutes } from "./routes/health.js";
import { createSettingsRoutes } from "./routes/settings.js";
import { createMobileDeviceRoutes } from "./routes/mobile-devices.js";
import { createAgentAccountRoutes } from "./routes/agent-accounts.js";
import { createUndeliveredRoutes } from "./routes/undelivered.js";
import { createSteerRoutes } from "./routes/steer.js";
import { createTaskRoutes, createScheduleRoutes } from "./routes/tasks.js";
import { createSyncRoutes } from "./routes/sync.js";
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

  app.use("*", localGuard(ctx.config.apiToken));
  app.onError((err, c) => errorHandler(err, c));

  app.route("/", createHealthRoutes(ctx));
  app.route("/", createProjectRoutes(ctx));
  app.route("/", createSessionRoutes(ctx));
  app.route("/", createBotRoutes(ctx));
  app.route("/", createCapabilityRoutes(ctx));
  app.route("/", createTeamRoutes(ctx));
  app.route("/", createEngineRoutes(ctx));
  app.route("/", createEventRoutes(ctx));
  app.route("/", createTurnRoutes(ctx));
  app.route("/", createApprovalRoutes(ctx));
  app.route("/", createSettingsRoutes(ctx));
  app.route("/", createMobileDeviceRoutes(ctx));
  app.route("/", createAgentAccountRoutes(ctx));
  app.route("/", createUndeliveredRoutes(ctx));
  app.route("/", createSteerRoutes(ctx));
  app.route("/", createTaskRoutes(ctx));
  app.route("/", createScheduleRoutes(ctx));
  app.route("/", createAccountRoutes(ctx));
  app.route("/", createSyncRoutes(ctx));

  mountStaticUi(app, ctx.config);

  return app;
}
