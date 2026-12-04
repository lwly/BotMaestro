import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultDaemonSocketPath } from "./main.js";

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
  /** daemon 入口 js；缺省取本包 dist/main.js（与本文件同目录）。 */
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
 * 默认入口：dist 运行时取同目录 main.js；src 直跑（vitest/tsx）时
 * 回落包根 dist/main.js（daemon 需先 build）。
 */
function defaultDaemonEntry(): string {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const sibling = join(here, "main.js");
  if (existsSync(sibling)) return sibling;
  return join(dirname(here), "dist", "main.js");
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
  const env: NodeJS.ProcessEnv = { ...process.env, BOTMAESTRO_DAEMON_SOCKET: socketPath };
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
