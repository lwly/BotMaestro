import { createServer, type Server } from "node:http";
import { loadRelayConfig } from "./config.js";
import { createRelayHttpHandler } from "./http.js";
import { RelayStore } from "./store.js";
import { attachRelayWs } from "./ws.js";

export interface RelayServerHandle {
  server: Server;
  store: RelayStore;
  close(): Promise<void>;
}

/** 组装 http（/health、/pairing/claim）+ ws（/ws 透传）单端口服务；测试与入口共用。 */
export function createRelayServer(): RelayServerHandle {
  const store = new RelayStore();
  const server = createServer(createRelayHttpHandler(store));
  attachRelayWs(server, store);
  return {
    server,
    store,
    close: () =>
      new Promise((resolve) => {
        store.closeAll();
        // 立即断开 keep-alive 连接，保证测试/优雅关闭不悬挂
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

async function main(): Promise<void> {
  const config = loadRelayConfig();
  const handle = createRelayServer();
  await new Promise<void>((resolve) => {
    handle.server.listen(config.port, config.host, resolve);
  });
  console.info(
    `BotMaestro relay-server ${config.host}:${config.port}（ws: /ws，health: /health）`,
  );

  const shutdown = (): void => {
    void handle.close().then(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

const isDirectRun = process.argv[1]?.endsWith("main.ts") || process.argv[1]?.endsWith("main.js");
if (isDirectRun) {
  void main();
}
