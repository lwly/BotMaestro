import { serve } from "@hono/node-server";
import { AppContext } from "./app-context.js";
import { loadConfig } from "./config.js";
import { createApp } from "./http/server.js";
import { ensureDataLayout } from "./persistence/data-dir.js";
import { ensureSeedData } from "./persistence/seed.js";

async function main(): Promise<void> {
  const config = loadConfig();
  await ensureDataLayout(config.dataDir);
  await ensureSeedData(config.dataDir);

  const ctx = await AppContext.create(config);
  const app = createApp(ctx);

  serve(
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