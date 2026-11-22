import { serve, type ServerType } from "@hono/node-server";
import { AppContext } from "./app-context.js";
import { loadConfig } from "./config.js";
import { createApp } from "./http/server.js";
import { ensureDataLayout } from "./persistence/data-dir.js";
import { ensureSeedData } from "./persistence/seed.js";

const SHUTDOWN_MS = 10_000;

async function main(): Promise<void> {
  const config = loadConfig();
  await ensureDataLayout(config.dataDir);
  await ensureSeedData(config.dataDir);

  const ctx = await AppContext.create(config);
  const app = createApp(ctx);

  let server: ServerType | undefined;
  let shuttingDown = false;

  const shutdown = async (reason: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`Harness 正在关闭（${reason}）…`);
    try {
      await ctx.shutdown();
    } catch (err) {
      console.error(err);
    }
    if (server) {
      server.close(() => process.exit(0));
      setTimeout(() => {
        console.error("关闭超时，强制退出");
        process.exit(1);
      }, SHUTDOWN_MS).unref();
    } else {
      process.exit(0);
    }
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  server = serve(
    {
      fetch: app.fetch,
      hostname: config.host,
      port: config.port,
    },
    (info) => {
      console.info(
        `BotMaestro Harness ${config.host}:${info.port} (data: ${config.dataDir})`,
      );
    },
  );
}

void main();