/**
 * 把 tsc 产出的 dist/main.js 打成单文件自包含 bundle（dist-bundle/），
 * 供 electron-builder extraResources 拷进 App Resources。
 * 打包后的 Resources/harness 没有 node_modules，必须把 hono/ws/zod 等
 * 全部内联；node 内置模块由 platform=node 自动 external。
 */
import { build } from "esbuild";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(pkgRoot, "dist-bundle");
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [join(pkgRoot, "dist", "main.js")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: join(outDir, "main.js"),
  sourcemap: false,
  legalComments: "none",
  logLevel: "warning",
  // CJS 依赖（ws 等）内联进 ESM 输出后 require 内置模块会失败，
  // 用 createRequire 垫片兜住。不用 import 声明，避免与源码里的
  // `import { createRequire }` 重复声明冲突。
  banner: {
    js: "const require = (await import('node:module')).createRequire(import.meta.url);",
  },
});

// Resources/harness 下没有带 "type": "module" 的 package.json，
// Node 会把 .js 当 CJS 解析，必须随 bundle 放一份。
writeFileSync(join(outDir, "package.json"), JSON.stringify({ type: "module" }));

// openapi-document.ts 的打包兜底：bundle 旁边放一份 openapi.json
copyFileSync(
  join(pkgRoot, "..", "protocol", "openapi", "openapi.json"),
  join(outDir, "openapi.json"),
);

console.log("harness bundle → dist-bundle/main.js");
