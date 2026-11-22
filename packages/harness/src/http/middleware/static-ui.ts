import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Context, Next } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import type { HarnessConfig } from "../../config.js";

export function mountStaticUi(app: { use: Function }, config: HarnessConfig): void {
  if (!config.serveUi || !existsSync(config.uiDistDir)) {
    return;
  }

  const root = config.uiDistDir;
  app.use(
    "/assets/*",
    serveStatic({
      root,
    }),
  );

  app.use("/*", async (c: Context, next: Next) => {
    const path = c.req.path;
    if (path === "/openapi.json") return next();
    if (path.startsWith("/channels") || path.startsWith("/health")) return next();
    if (path.startsWith("/transcripts")) return next();
    if (path.startsWith("/approvals")) return next();
    if (path.startsWith("/turns")) return next();
    if (path.startsWith("/engines")) return next();
    if (path.startsWith("/settings")) return next();
    if (path.startsWith("/bots")) return next();
    if (path.startsWith("/teams")) return next();
    if (path === "/api" || path.startsWith("/api/")) return next();

    if (path !== "/" && existsSync(join(root, path))) {
      return serveStatic({ root })(c, next);
    }
    return serveStatic({ root, path: "index.html" })(c, next);
  });
}