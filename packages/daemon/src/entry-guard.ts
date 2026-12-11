/**
 * 独立 daemon 入口判定（不依赖任何运行时副作用，便于单测）。
 *
 * 早期只靠 argv 后缀判定（`main.ts` / `daemon/dist/main.js`），打包版
 * `Resources/harness/main.js` 不匹配 → 被 spawn 的 harness 不进入 daemon
 * 分支，而是完整跑一遍 harness 启动流程，再拉起下一个 harness（链式自我复制）。
 *
 * 现在改为「显式环境变量优先」：
 * 1. `BOTMAESTRO_AS_DAEMON=1`：拉起方（ensureDaemonRunning）注入，打包 bundle
 *    `daemon.js` 与 harness `main.js` 文件名无法区分时靠它定夺；
 * 2. 否则沿用 argv 后缀（dev `src/main.ts`、tsc `dist/main.js`、bundle `daemon.js`）。
 */

/** 拉起 daemon 子进程时注入的环境变量名。 */
export const DAEMON_ENTRY_ENV = "BOTMAESTRO_AS_DAEMON";

/**
 * 当前进程是否应作为独立 daemon 启动。
 * @param argv1 进程入口（默认 process.argv[1]）；被测试/库引用时为 vitest 等路径。
 * @param env 环境变量（默认 process.env）。
 */
export function isDaemonEntrypoint(
  argv1: string | undefined = process.argv[1],
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if ((env[DAEMON_ENTRY_ENV] ?? "").trim().toLowerCase() === "1") return true;
  if (!argv1) return false;
  return (
    argv1.endsWith("main.ts") ||
    argv1.endsWith("daemon/dist/main.js") ||
    argv1.endsWith("daemon.js")
  );
}
