import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { ensureDaemonRunning, stopDaemon } from "@botmaestro/daemon";
import type { ChildProcess } from "node:child_process";
import { Hono } from "hono";
import { AppContext } from "./app-context.js";
import { loadConfig, HARNESS_VERSION } from "./config.js";
import { createApp } from "./http/server.js";
import {
  EXIT_PORT_OCCUPIED,
  probeAuthorizedEndpoint,
  probeExistingHarness,
} from "./http/port-conflict.js";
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
import { startParentWatch } from "./runtime/parent-watch.js";
import { resolveBundledDaemonEntry } from "./runtime/daemon-entry.js";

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
  // 恢复模式同样可能端口被占：走统一的 listen 失败出口，避免未捕获崩溃
  server.on("error", (err: NodeJS.ErrnoException) => {
    void exitForListenError(err, {
      host: config.host,
      port: config.port,
      apiToken: config.apiToken,
      cleanup: async () => {},
    });
  });
  // 只读恢复模式同样启用父进程死亡探测：桌面端死掉后不残留恢复服务
  startParentWatch({
    enabled: config.parentWatchEnabled,
    onParentGone: () => {
      console.info("只读恢复模式随父进程退出");
      server.close(() => process.exit(0));
      // close 卡住（如残留连接）也兜底退出
      setTimeout(() => process.exit(0), SHUTDOWN_MS).unref();
    },
  });
  return server;
}

/** 用 lsof 查占用端口的进程（macOS/Linux），返回「PID xxx（命令名）」，失败返回空串。 */
function findPortOccupier(port: number): string {
  try {
    const stdout = execFileSync(
      "lsof",
      ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
      { encoding: "utf8", timeout: 5_000 },
    );
    const line = stdout.trim().split("\n").slice(1)[0]?.trim() ?? "";
    const parts = line.split(/\s+/);
    if (parts.length >= 2) return `PID ${parts[1]}（${parts[0]}）`;
  } catch {
    /* lsof 不可用或无监听者 */
  }
  return "";
}

/**
 * listen 失败的统一出口：绝不触发 unhandled 'error' event 崩溃。
 * EADDRINUSE → 先 /health 探活，再带本进程令牌校验身份：
 * - /health 非 2xx → 非 Harness 服务占用 → 打印 PID 后以专用退出码 78 退出；
 * - 鉴权端点 2xx（同 token，同信任实例）→ 以 0 优雅退出（desktop 静默复用）；
 * - 鉴权 401/403（孤儿实例旧 token / 未知服务）→ 打印 PID 后以 78 退出；
 * 其余 listen 错误以 1 退出。
 */
async function exitForListenError(
  err: NodeJS.ErrnoException,
  opts: {
    host: string;
    port: number;
    apiToken: string;
    cleanup: () => Promise<void>;
  },
): Promise<never> {
  console.error(
    `Harness 监听 ${opts.host}:${opts.port} 失败：${err.code ?? "ERROR"} ${err.message}`,
  );
  await opts.cleanup().catch(() => {});
  if (err.code === "EADDRINUSE") {
    if (await probeExistingHarness(opts.host, opts.port)) {
      if (await probeAuthorizedEndpoint(opts.host, opts.port, opts.apiToken)) {
        console.info(
          `端口 ${opts.port} 已有同令牌的健康 Harness 实例（/health 与鉴权端点探测通过），本进程视为可复用实例，以退出码 0 优雅退出。`,
        );
        process.exit(0);
      }
      const occupierMismatch = findPortOccupier(opts.port);
      console.error(
        `端口 ${opts.port} 已有 /health 探活通过的实例，但令牌校验失败（401/403）：` +
          `是持有旧令牌的孤儿 BotMaestro 实例或未知服务${occupierMismatch ? `：${occupierMismatch}` : ""}。` +
          `请退出占用进程后重试（可用 lsof -iTCP:${opts.port} -sTCP:LISTEN 查看）。`,
      );
      process.exit(EXIT_PORT_OCCUPIED);
    }
    const occupier = findPortOccupier(opts.port);
    console.error(
      `端口 ${opts.port} 被非 Harness 进程占用${occupier ? `：${occupier}` : "（无法识别占用进程）"}。` +
        `请退出占用进程后重试（可用 lsof -iTCP:${opts.port} -sTCP:LISTEN 查看）。`,
    );
    process.exit(EXIT_PORT_OCCUPIED);
  }
  process.exit(1);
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
  // 派生路径统一锚点：daemon socket、relay 凭据、手机设备表、agent 账号目录等
  // 都从 BOTMAESTRO_DATA_DIR（或 profile 默认）派生；这里把解析结果回写 env，
  // 保证后续模块（含子进程）与 dataDir/profile 保持一致，不再硬编码 ~/.botmaestro。
  process.env.BOTMAESTRO_DATA_DIR ??= config.dataDir;
  await ensureDataLayout(config.dataDir);
  if (!config.apiToken) {
    config = { ...config, apiToken: await loadOrCreateApiToken(config.dataDir) };
  }
  await ensureSeedData(config.dataDir);

  let lastMigration: MigrationSummary | null;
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
  let migrationV08: Awaited<ReturnType<typeof migrateV08IfNeeded>>;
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

  // 本次启动拉起的 daemon 子进程（复用已有实例时为 undefined，退出时不动它）
  let spawnedDaemon: ChildProcess | undefined;
  // 本次拉起实例的 socket 路径（复用实例不记录，退出时不清理别人的 socket）
  let spawnedDaemonSocket: string | undefined;

  // daemon 启用点（P0/M3）：拉起或复用常驻 daemon，并注入 socket 路径，
  // DriverHost.createProcessHost 据此切 DaemonProcessHost——引擎进程由 daemon
  // 持有，harness 重启可经 list/replay 对账回挂（M3-2/M4-1 韧性能力的前提）。
  // BOTMAESTRO_DAEMON_ENABLED=false 显式跳过（回落进程内宿主，行为同 v0.7）。
  if ((process.env.BOTMAESTRO_DAEMON_ENABLED ?? "true").trim().toLowerCase() !== "false") {
    try {
      // socket 路径从 dataDir 派生：dev（~/.botmaestro-dev）与打包版（~/.botmaestro）
      // 各自独立 daemon，互不抢占。
      // entryPath 只在打包 bundle 布局（同级存在 daemon.js）时显式给出：
      // 否则 daemon 包的 sibling 猜测会命中 harness 自己的 main.js 造成自我复制。
      const daemon = await ensureDaemonRunning({
        socketPath: join(config.dataDir, "daemon", "daemon.sock"),
        entryPath: resolveBundledDaemonEntry(),
      });
      process.env.BOTMAESTRO_DAEMON_SOCKET = daemon.socketPath;
      if (daemon.spawned) {
        spawnedDaemon = daemon.child;
        spawnedDaemonSocket = daemon.socketPath;
        console.info(`BotMaestro daemon 已启动（${daemon.socketPath}）`);
      } else {
        console.info(`BotMaestro daemon 复用已有实例（${daemon.socketPath}）`);
      }
    } catch (err) {
      // 降级：清掉环境变量走进程内宿主，harness 功能不受影响
      console.warn("daemon 启动失败，回落进程内宿主", err);
      delete process.env.BOTMAESTRO_DAEMON_SOCKET;
    }
  }

  const ctx = await AppContext.create(config, lastMigration);
  const app = createApp(ctx);

  // const 声明在 serve 调用点（下方）：shutdown 闭包按词法绑定引用，
  // 信号/错误处理触发时必已初始化，不存在 TDZ 风险。
  let shuttingDown = false;

  const shutdown = async (reason: string, cleanSocketFile = false): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`Harness 正在关闭（${reason}）…`);
    const hadActiveTurns = ctx.turns.activeCount > 0;
    try {
      await ctx.shutdown();
    } catch (err) {
      console.error(err);
    }
    // keep 策略下有存活回合时保留本次拉起的 daemon（否则进程随 daemon 停止而被杀）；
    // 无存活回合仍回收，避免留下空转的常驻进程。复用的实例始终归原启动方所有。
    const keepDaemonAlive =
      spawnedDaemon !== undefined &&
      config.shutdownTurns === "keep" &&
      hadActiveTurns &&
      ctx.driverHost.daemonHost !== null;
    if (spawnedDaemon && !keepDaemonAlive) {
      await stopDaemon(spawnedDaemon).catch(() => {});
      // daemon 被 SIGKILL 兜底强杀时不会自清 socket 文件，这里按需兜底删除
      if (cleanSocketFile && spawnedDaemonSocket) {
        await rm(spawnedDaemonSocket, { force: true }).catch(() => {});
      }
    } else if (keepDaemonAlive) {
      console.info("按 shutdownTurns=keep 保留 daemon 与存活引擎进程");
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

  const server = serve(
    {
      fetch: app.fetch,
      hostname: config.host,
      port: config.port,
    },
    (info) => {
      console.info(
        `BotMaestro Harness ${config.host}:${info.port} (data: ${config.dataDir})`,
      );
      // 防孤儿兜底：服务就绪后开始探测父进程（桌面端壳），父进程死亡
      // （旧版被删后子进程被 reparent 到 launchd）即走优雅退出，
      // 不再残留僵尸实例占用端口。unref 定时器不影响 SIGTERM 正常退出。
      startParentWatch({
        enabled: config.parentWatchEnabled,
        onParentGone: () => shutdown("父进程死亡（防孤儿占端口）", true),
      });
      // 远程指挥：监听成功后再连云端（主动连出，不占本地端口）。
      // 放在回调里而非立即执行，避免端口冲突进程退出前白连一次。
      if (ctx.relay) {
        void ctx.relay.start().then(() => {
          console.info(`Relay Client 已启动 → ${ctx.config.relayUrl}`);
        }).catch((err) => {
          console.error("Relay Client 启动失败", err);
        });
      }
    },
  );

  // listen 失败（典型：8799 被残留进程占用）不能变成 unhandled 'error'
  // event 直接崩溃——按可复用实例 / 端口占用分流，给出明确退出码与日志。
  server.on("error", (err: NodeJS.ErrnoException) => {
    void exitForListenError(err, {
      host: config.host,
      port: config.port,
      apiToken: config.apiToken,
      cleanup: async () => {
        // 本进程尚未对外服务即退出：回收刚拉起的 daemon 与上下文资源
        try {
          await ctx.shutdown();
        } catch {
          /* 忽略 */
        }
        if (spawnedDaemon) {
          await stopDaemon(spawnedDaemon).catch(() => {});
        }
      },
    });
  });
}

void main();
