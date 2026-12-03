import { randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { Hono } from "hono";
import { AppContext } from "./app-context.js";
import { loadConfig, HARNESS_VERSION } from "./config.js";
import { createApp } from "./http/server.js";
import { errorHandler } from "./http/middleware/error-handler.js";
import { localGuard } from "./http/middleware/local-guard.js";
import { ensureDataLayout } from "./persistence/data-dir.js";
import {
  ensureSeedData,
} from "./persistence/seed.js";
import {
  migrateV06IfNeeded,
  MigrationError,
  type MigrationSummary,
} from "./persistence/migrate-v06.js";
import { migrateV08IfNeeded } from "./persistence/migrate-v08.js";

const SHUTDOWN_MS = 10_000;

process.on("unhandledRejection", (err) => {
  console.error("未处理的异步错误", err);
});

/**
 * 只读恢复模式：v0.5 → v0.6 迁移失败（如 JSON 损坏）时不覆盖旧数据，
 * 仅启动一个只暴露 /health 的最小服务并透出中文错误提示（PRD F-PJ-10）。
 */
function startRecoveryServer(
  config: ReturnType<typeof loadConfig>,
  error: MigrationError,
): ServerType {
  const app = new Hono();
  app.use("*", localGuard(config.apiToken));
  app.onError((err, c) => errorHandler(err, c));
  app.get("/health", (c) =>
    c.json({
      ok: false,
      version: HARNESS_VERSION,
      dataDir: config.dataDir,
      engines: [],
      lastMigration: null,
      recovery: error.message,
    }),
  );
  app.all("*", (c) =>
    c.json(
      {
        error: {
          code: "INTERNAL",
          message: `数据迁移失败，已进入只读恢复模式：${error.message}`,
        },
      },
      503,
    ),
  );
  const server = serve(
    { fetch: app.fetch, hostname: config.host, port: config.port },
    (info) => {
      console.error(
        `BotMaestro 只读恢复模式 ${config.host}:${info.port} (data: ${config.dataDir})`,
      );
      console.error(`迁移失败：${error.message}`);
    },
  );
  return server;
}

function assertNodeVersion(): void {
  const major = Number(process.versions.node.split(".")[0]);
  if (!Number.isFinite(major) || major < 20) {
    console.error(
      `BotMaestro 需要 Node.js 20 或更高版本才能使用加密，当前是 ${process.version}`,
    );
    process.exit(1);
  }
}

async function loadOrCreateApiToken(dataDir: string): Promise<string> {
  const tokenPath = join(dataDir, "api-token");
  try {
    const existing = (await readFile(tokenPath, "utf8")).trim();
    if (existing) return existing;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw err;
  }
  const token = randomBytes(32).toString("hex");
  await writeFile(tokenPath, token, { encoding: "utf8", mode: 0o600 });
  await chmod(tokenPath, 0o600);
  return token;
}

async function main(): Promise<void> {
  assertNodeVersion();
  let config = loadConfig();
  await ensureDataLayout(config.dataDir);
  if (!config.apiToken) {
    config = { ...config, apiToken: await loadOrCreateApiToken(config.dataDir) };
  }
  await ensureSeedData(config.dataDir);

  let lastMigration: MigrationSummary | null = null;
  try {
    lastMigration = await migrateV06IfNeeded(config.dataDir);
  } catch (err) {
    if (err instanceof MigrationError) {
      startRecoveryServer(config, err);
      return;
    }
    throw err;
  }
  if (lastMigration) {
    console.info(
      `数据迁移完成：${lastMigration.projectCount} 个项目、${lastMigration.sessionCount} 个会话（备份见 <dataDir>/backup-v0.5/）`,
    );
  }

  // M5-1：v0.7 → v0.8 会话宿主标记（taskHostOf）回填迁移；失败同进只读恢复模式
  let migrationV08: Awaited<ReturnType<typeof migrateV08IfNeeded>> = null;
  try {
    migrationV08 = await migrateV08IfNeeded(config.dataDir);
  } catch (err) {
    if (err instanceof MigrationError) {
      startRecoveryServer(config, err);
      return;
    }
    throw err;
  }
  if (migrationV08) {
    console.info(
      `v0.8 数据迁移完成：回填 ${migrationV08.backfilledSessions} 个会话的任务宿主标记（备份见 <dataDir>/backup-v0.7/）`,
    );
  }

  const ctx = await AppContext.create(config, lastMigration);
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

  // 远程指挥：Harness 起来后再连云端（主动连出，不占本地端口）
  if (ctx.relay) {
    void ctx.relay.start().then(() => {
      console.info(`Relay Client 已启动 → ${ctx.config.relayUrl}`);
    }).catch((err) => {
      console.error("Relay Client 启动失败", err);
    });
  }
}

void main();
