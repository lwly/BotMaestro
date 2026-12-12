/**
 * preload 打包（sandbox: true 的前置）：
 * sandboxed 渲染进程的 preload 只有受限 require（仅能加载 electron），
 * 本地拆分的模块必须打包成单个 CommonJS 文件；type:module 包内
 * CJS 需用 .cjs 扩展名（.js 会被按 ESM 解析）。
 * electron 模块本身 external——沙箱注入的受限 require 提供。
 */
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: [join(pkgRoot, "src", "preload.ts")],
  outfile: join(pkgRoot, "dist", "preload.cjs"),
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node18",
  external: ["electron"],
  logLevel: "info",
});
console.log("[desktop] preload 打包完成 → dist/preload.cjs");
