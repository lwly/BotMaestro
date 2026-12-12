import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context, Next } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import type { HarnessConfig } from "../../config.js";
import { isApiPath } from "../api-paths.js";

export function mountStaticUi(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- hono use 的 handler 重载签名复杂，结构化最小化即可
  app: { use: (path: string, ...handlers: any[]) => any },
  config: HarnessConfig,
): void {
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
    if (isApiPath(path)) return next();
    if (path === "/api" || path.startsWith("/api/")) return next();

    if (path !== "/" && path !== "/index.html" && existsSync(join(root, path))) {
      return serveStatic({ root })(c, next);
    }
    return sendIndex(c, join(root, "index.html"), config.apiToken);
  });
}

/** 导航进本机页面时把令牌写进 HTML。跨站读取拿不到，脚本才能带上请求头。 */
function shouldInjectToken(c: Context): boolean {
  const site = c.req.header("sec-fetch-site");
  return !site || site === "none" || site === "same-origin";
}

async function sendIndex(c: Context, file: string, apiToken: string) {
  let html = await readFile(file, "utf8");
  if (apiToken && /^[a-f0-9]+$/i.test(apiToken) && shouldInjectToken(c)) {
    const meta = `<meta name="botmaestro-token" content="${apiToken}">`;
    html = html.includes("</head>")
      ? html.replace("</head>", `${meta}</head>`)
      : `${meta}${html}`;
  }
  return c.html(html);
}