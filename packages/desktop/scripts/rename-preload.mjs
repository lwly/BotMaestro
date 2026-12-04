/**
 * build 后处理：Electron 的 preload 脚本按扩展名决定模块格式——
 * .js 按 CommonJS 加载，ESM preload 必须是 .mjs（且 sandbox: false）。
 * tsc 产物 dist/preload.js 是 ESM，不重命名会在加载时抛
 * "Cannot use import statement outside a module" 并静默失败，
 * 导致 window.botmaestroDesktop 未注入（工作目录/技能目录的
 * 原生「浏览…」按钮全部消失）。
 */
import { rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const from = join(distDir, "preload.js");
const to = join(distDir, "preload.mjs");

try {
  await rename(from, to);
  console.log("[desktop] dist/preload.js -> dist/preload.mjs");
} catch (err) {
  if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
    console.warn("[desktop] dist/preload.js 不存在，跳过重命名");
  } else {
    throw err;
  }
}
