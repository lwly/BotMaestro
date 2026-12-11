/**
 * 把 tsc 产出的 dist/main.js 打成单文件自包含 bundle（dist-bundle/），
 * 供 electron-builder extraResources 拷进 App Resources。
 * 打包后的 Resources/harness 没有 node_modules，必须把 hono/ws/zod 等
 * 全部内联；node 内置模块由 platform=node 自动 external。
 *
 * 产出两个独立入口：
 * - main.js   —— harness 主体；
 * - daemon.js —— @botmaestro/daemon 独立入口。二者同处 Resources/harness/，
 *   harness 经 ensureDaemonRunning 以 daemon.js 拉起常驻 daemon。
 *   早期只打 main.js，导致 harness 把自己（main.js）当 daemon 再拉起，
 *   形成链式自我复制，必须保留这个独立入口。
 */
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(pkgRoot, "dist-bundle");
mkdirSync(outDir, { recursive: true });

const harnessEntry = join(pkgRoot, "dist", "main.js");
const daemonEntry = join(pkgRoot, "..", "daemon", "dist", "main.js");

// 纯 ESM 脚本，不能写 TS 类型断言；入口清单用普通数组即可。
for (const [label, entry] of [
  ["harness", harnessEntry],
  ["daemon", daemonEntry],
]) {
  if (!existsSync(entry)) {
    console.error(
      `缺少 ${label} 构建产物：${entry}\n` +
        `请先执行 pnpm -F @botmaestro/${label} build（root 的 pnpm -r run build 会按依赖拓扑自动满足）`,
    );
    process.exit(1);
  }
}

/** 两个入口共用的 bundle 选项（保持产物形态一致）。 */
const sharedOptions = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: false,
  legalComments: "none",
  logLevel: "warning",
  // CJS 依赖（ws 等）内联进 ESM 输出后 require 内置模块会失败，
  // 用 createRequire 垫片兜住。不用 import 声明，避免与源码里的
  // `import { createRequire }` 重复声明冲突。
  banner: {
    js: "const require = (await import('node:module')).createRequire(import.meta.url);",
  },
};

await build({
  ...sharedOptions,
  entryPoints: [harnessEntry],
  outfile: join(outDir, "main.js"),
});

// daemon 独立入口：harness 显式以同级 daemon.js 拉起（见 harness/src/runtime/daemon-entry.ts）
await build({
  ...sharedOptions,
  entryPoints: [daemonEntry],
  outfile: join(outDir, "daemon.js"),
});

// Resources/harness 下没有带 "type": "module" 的 package.json，
// Node 会把 .js 当 CJS 解析，必须随 bundle 放一份（对 main.js / daemon.js 同时生效）。
writeFileSync(join(outDir, "package.json"), JSON.stringify({ type: "module" }));

// openapi-document.ts 的打包兜底：bundle 旁边放一份 openapi.json
copyFileSync(
  join(pkgRoot, "..", "protocol", "openapi", "openapi.json"),
  join(outDir, "openapi.json"),
);

console.log("harness bundle → dist-bundle/main.js");
console.log("daemon bundle → dist-bundle/daemon.js");
