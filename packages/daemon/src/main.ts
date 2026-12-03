import { homedir } from "node:os";
import { join } from "node:path";
import { DaemonServer } from "./server.js";

/** 默认 socket 路径（macOS Unix socket；Windows 后续换 named pipe）。 */
export function defaultDaemonSocketPath(): string {
  return join(homedir(), ".botmaestro", "daemon", "daemon.sock");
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

// 独立运行入口；被测试/库引用时不启动
if (process.argv[1]?.endsWith("main.ts") || process.argv[1]?.endsWith("daemon/dist/main.js")) {
  void main();
}

export { DaemonServer } from "./server.js";
export { OutputRing } from "./ring.js";
