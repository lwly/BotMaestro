import { join } from "node:path";
import { resolveDataDir } from "@botmaestro/protocol";
import { isDaemonEntrypoint } from "./entry-guard.js";
import { DaemonServer } from "./server.js";

/**
 * 默认 socket 路径（macOS Unix socket；Windows 后续换 named pipe）。
 * 从数据目录派生（BOTMAESTRO_DATA_DIR > profile 默认：production ~/.botmaestro、
 * dev ~/.botmaestro-dev），独立直跑 daemon 也与 harness 数据目录保持一致。
 */
export function defaultDaemonSocketPath(): string {
  return join(resolveDataDir(), "daemon", "daemon.sock");
}

/** 独立入口：BOTMAESTRO_DAEMON_SOCKET 覆盖路径。 */
async function main(): Promise<void> {
  const socketPath = process.env.BOTMAESTRO_DAEMON_SOCKET?.trim() || defaultDaemonSocketPath();
  const server = new DaemonServer(socketPath);
  await server.listen();
  console.info(`BotMaestro daemon listening on ${socketPath}`);
  const stop = (): void => {
    void server.close().then(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

// 独立运行入口；被测试/库引用时不启动（判定逻辑见 entry-guard.ts）
if (isDaemonEntrypoint()) {
  void main();
}

export { DaemonServer } from "./server.js";
export { OutputRing } from "./ring.js";
export { DAEMON_ENTRY_ENV, isDaemonEntrypoint } from "./entry-guard.js";
