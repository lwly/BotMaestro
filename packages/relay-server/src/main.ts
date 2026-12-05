import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { resolveDataDir } from "@botmaestro/protocol";
import { loadRelayConfig } from "./config.js";
import { createRelayHttpHandler } from "./http.js";
import { RelayStore } from "./store.js";
import { attachRelayWs } from "./ws.js";

export interface RelayServerHandle {
  server: Server;
  store: RelayStore;
  close(): Promise<void>;
}

/** 组装 http + ws 单端口服务；测试与入口共用。enrollToken 为空时拒绝登记。 */
export function createRelayServer(opts: { store?: RelayStore; enrollToken?: string } = {}): RelayServerHandle {
  const store = opts.store ?? new RelayStore();
  const server = createServer(createRelayHttpHandler(store, opts.enrollToken ?? ""));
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

export function defaultRelayDataDir(): string {
  return process.env.RELAY_DATA_DIR ?? join(resolveDataDir(), "relay-server");
}

async function ensureEnrollToken(dataDir: string): Promise<string> {
  const fromEnv = process.env.RELAY_ENROLL_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const path = join(dataDir, "enroll-token");
  try {
    const existing = (await readFile(path, "utf8")).trim();
    if (existing) return existing;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw err;
  }
  const token = randomBytes(32).toString("hex");
  await mkdir(dataDir, { recursive: true });
  await writeFile(path, token, { encoding: "utf8", mode: 0o600 });
  return token;
}

async function main(): Promise<void> {
  const config = loadRelayConfig();
  const dataDir = defaultRelayDataDir();
  await mkdir(dataDir, { recursive: true });
  const enrollToken = await ensureEnrollToken(dataDir);
  const store = await RelayStore.open(join(dataDir, "devices.json"));
  const handle = createRelayServer({ store, enrollToken });
  await new Promise<void>((resolve) => {
    handle.server.listen(config.port, config.host, resolve);
  });
  console.info(
    `BotMaestro relay-server ${config.host}:${config.port}（ws: /ws，health: /health）`,
  );
  console.info(`设备登记令牌文件：${join(dataDir, "enroll-token")}`);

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
