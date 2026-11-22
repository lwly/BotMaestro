import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { createApp } from "./http/server.js";
import { ensureDataLayout } from "./persistence/data-dir.js";
import { DriverHost } from "./runtime/driver-host.js";

async function main(): Promise<void> {
  const config = loadConfig();
  await ensureDataLayout(config.dataDir);

  const driverHost = new DriverHost();
  const app = createApp(config, driverHost);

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