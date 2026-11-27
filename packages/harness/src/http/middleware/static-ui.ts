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
    // API route prefixes must match the routes registered in ../server.ts so the
    // SPA fallback never intercepts backend requests.
    const apiPrefixes = [
      "/projects",
      "/sessions",
      "/bots",
      "/teams",
      "/engines",
      "/transcripts",
      "/approvals",
      "/turns",
      "/settings",
      "/account",
      "/sync",
      "/health",
    ];
    if (apiPrefixes.some((prefix) => path.startsWith(prefix))) return next();
    if (path === "/api" || path.startsWith("/api/")) return next();

    if (path !== "/" && existsSync(join(root, path))) {
      return serveStatic({ root })(c, next);
    }
    return serveStatic({ root, path: "index.html" })(c, next);
  });
}