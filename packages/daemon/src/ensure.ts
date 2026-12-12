import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultDaemonSocketPath } from "./main.js";
import { DAEMON_ENTRY_ENV } from "./entry-guard.js";

/**
 * 探测 daemon 是否存活：能建立 socket 连接即视为存活（连上立即断开）。
 * 陈旧 socket 文件（进程已死）会 ECONNREFUSED → false。
 */
export function isDaemonAlive(socketPath: string, timeoutMs = 1_000): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (alive: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(alive);
    };
    const socket = connect(socketPath);
    const timer = setTimeout(() => done(false), timeoutMs);
    timer.unref();
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

export interface EnsureDaemonOptions {
  /** 覆盖 socket 路径；缺省 BOTMAESTRO_DAEMON_SOCKET → defaultDaemonSocketPath()。 */
  socketPath?: string;
  /** daemon 入口 js；缺省取本文件同级 daemon.js（打包 bundle）→ main.js（dist）。 */
  entryPath?: string;
  /** 等待 socket 就绪的超时（毫秒）。 */
  timeoutMs?: number;
}

export interface EnsureDaemonResult {
  socketPath: string;
  /** true = 本次拉起（调用方拥有生命周期，退出时可随行关闭）；false = 复用已有实例。 */
  spawned: boolean;
  /** 本次拉起的 daemon 子进程；复用时为 undefined。 */
  child?: ChildProcess;
}

/**
 * 默认入口：
 * 1. dist 运行时取同目录 daemon.js —— 打包 bundle（Resources/harness/daemon.js）
 *    与 harness main.js 同级，必须优先命中，否则会误把 harness 自己当 daemon；
 * 2. 同目录 main.js —— tsc 产出的 daemon dist；
 * 3. 包根 dist/main.js —— src 直跑（vitest/tsx）布局回落（daemon 需先 build）。
 */
function defaultDaemonEntry(): string {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const bundled = join(here, "daemon.js");
  if (existsSync(bundled)) return bundled;
  const sibling = join(here, "main.js");
  if (existsSync(sibling)) return sibling;
  return join(dirname(here), "dist", "main.js");
}

/** best-effort realpath：文件不存在/权限受限（沙箱）时退回 path.resolve。 */
function bestEffortRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** 比较用的归一化路径（Windows 大小写不敏感，只做 best-effort 归一）。 */
function normalizeEntryPath(path: string): string {
  const abs = bestEffortRealpath(path);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

/**
 * 自指防护：解析出的 daemon 入口是否就是当前进程入口（真实路径比较，
 * 兼容符号链接 / ./.. 归一）。命中即不可 spawn —— 否则每个 harness 都会
 * 再拉起一个 harness，形成链式自我复制（旧版事故的根因）。
 */
export function isSelfEntry(
  entryPath: string,
  argv1: string | undefined = process.argv[1],
): boolean {
  if (!argv1) return false;
  return normalizeEntryPath(entryPath) === normalizeEntryPath(argv1);
}

/**
 * 确保 daemon 在运行（启用点，P0）：
 * 已有存活实例 → 直接复用（不重复拉起）；
 * 没有 → 以当前 Node 运行时拉起 daemon 子进程并等待 socket 就绪。
 *
 * 拉起失败抛错，由调用方决定降级（如 harness 回落进程内宿主）。
 * harness 经 ELECTRON_RUN_AS_NODE 运行时，子进程同样携带该标记。
 */
export async function ensureDaemonRunning(
  options: EnsureDaemonOptions = {},
): Promise<EnsureDaemonResult> {
  const socketPath =
    options.socketPath?.trim() ||
    process.env.BOTMAESTRO_DAEMON_SOCKET?.trim() ||
    defaultDaemonSocketPath();

  if (await isDaemonAlive(socketPath)) {
    return { socketPath, spawned: false };
  }

  const entry = options.entryPath ?? defaultDaemonEntry();
  // 自指防护（P0）：入口 == 当前进程入口时绝不 spawn，交由调用方降级
  // （harness 会回落到进程内宿主），从源头杜绝链式自我复制。
  if (isSelfEntry(entry)) {
    throw new Error(
      `daemon 自指防护：解析出的入口即当前进程（${entry}），已拒绝拉起以避免链式自我复制；` +
        `请由调用方显式传入独立的 daemon 入口（如 Resources/harness/daemon.js）`,
    );
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    BOTMAESTRO_DAEMON_SOCKET: socketPath,
    // 显式标记：保证被拉起的入口一定走 daemon 分支（不依赖 argv 文件名猜测）
    [DAEMON_ENTRY_ENV]: "1",
  };
  if (process.env.ELECTRON_RUN_AS_NODE === "1") {
    env.ELECTRON_RUN_AS_NODE = "1";
  }
  const child = spawn(process.execPath, [entry], {
    env,
    stdio: "ignore",
    detached: false,
  });
  // spawn 失败（ENOENT 等）不监听 error 会变成未捕获异常
  child.on("error", (err) => console.error("daemon 子进程 spawn 失败", err));

  const timeoutMs = options.timeoutMs ?? 5_000;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    if (await isDaemonAlive(socketPath, 500)) {
      return { socketPath, spawned: true, child };
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  try {
    child.kill("SIGKILL");
  } catch {
    /* 已退出 */
  }
  // 双实例竞态收尾：本实例因抢占防护拒绝监听而退出时，胜出的存活实例
  // 已在 socket 上——直接复用而非误报启动失败
  if (await isDaemonAlive(socketPath, 500)) {
    return { socketPath, spawned: false };
  }
  throw new Error(`daemon 启动失败：socket 未在 ${timeoutMs}ms 内就绪（${socketPath}）`);
}

/** 优雅停止 daemon：SIGTERM → 宽限后 SIGKILL（仅对本次拉起的实例调用）。 */
export async function stopDaemon(
  child: ChildProcess,
  options: { graceMs?: number } = {},
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const graceMs = options.graceMs ?? 3_000;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* 已退出 */
      }
      resolve();
    }, graceMs);
    timer.unref();
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}
