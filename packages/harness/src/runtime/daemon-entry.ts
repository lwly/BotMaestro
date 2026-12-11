/**
 * 打包版 daemon 入口解析（harness 侧）。
 *
 * 背景：打包产物是 esbuild 单文件 bundle，`Resources/harness/` 下只有
 * main.js（harness 主体）、daemon.js（常驻 daemon）、openapi.json 与
 * package.json。@botmaestro/daemon 的 ensureDaemonRunning 无法靠自身
 * import.meta.url 区分「我是 harness 还是 daemon」，若退回 sibling
 * main.js 就会把 harness 自己再拉起一次（链式自我复制）。
 *
 * 因此这里由 harness 显式给出 daemon 入口：只认「当前进程入口的同级
 * daemon.js」，绝不硬编码 App Resources 路径；文件不存在（dev / tsc
 * 布局）时返回 undefined，交给 daemon 包的默认解析逻辑。
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** 打包 bundle 中 daemon 入口的文件名（与 bundle.mjs 的产物一致）。 */
export const BUNDLED_DAEMON_ENTRY_NAME = "daemon.js";

/**
 * 解析同级的打包版 daemon 入口。
 * @param argv1 当前进程入口（默认 process.argv[1]），仅取其目录，
 *              不信任文件名——bundle 里可能是 main.js，也可能是别的路径。
 * @param exists 存在性探测（单测可注入）。
 * @returns 命中的 daemon 入口绝对路径；不存在或拿不到入口时 undefined。
 */
export function resolveBundledDaemonEntry(
  argv1: string | undefined = process.argv[1],
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  if (!argv1) return undefined;
  const candidate = join(dirname(argv1), BUNDLED_DAEMON_ENTRY_NAME);
  return exists(candidate) ? candidate : undefined;
}
