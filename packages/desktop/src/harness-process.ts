import { spawn, type ChildProcess } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { profileDefaults, resolveProfile } from "@botmaestro/protocol";

export interface HarnessSpawnOptions {
  nodeBin?: string;
  harnessEntry: string;
  uiDistDir: string;
  host?: string;
  port?: number;
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
  stdio?: "inherit" | "pipe" | "ignore";
}

export interface WaitForHealthOptions {
  url: string;
  timeoutMs?: number;
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** 返回 true 时立即停止轮询并正常返回（由调用方决定后续，如端口占用分支）。 */
  shouldAbort?: () => boolean;
}

/** Harness 端口被非 Harness 进程占用时的专用退出码（sysexits.h EX_CONFIG）。 */
export const HARNESS_EXIT_PORT_OCCUPIED = 78;

/**
 * 子进程以端口占用退出码（78）结束且 waitForHealth 被中止时抛出，
 * 调用方据此给出可操作指引而不是笼统的「已退出」。
 */
export class HarnessPortOccupiedError extends Error {
  constructor(url: string) {
    super(`Harness 无法监听 ${url}：端口被其他进程占用`);
    this.name = "HarnessPortOccupiedError";
  }
}

/** 探测 url 的 /health 是否为健康 Harness（GET 2xx 即健康，/health 免令牌）。 */
export async function probeHarnessHealth(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 3_000,
): Promise<boolean> {
  try {
    const res = await fetchImpl(url.replace(/\/$/, "") + "/health", {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** 用 lsof 查占用端口的进程（macOS/Linux），返回「PID xxx（命令名）」，失败返回空串。 */
export function findPortOccupierInfo(port: number): string {
  try {
    const out = execFileSync(
      "lsof",
      ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
      { encoding: "utf8", timeout: 5_000 },
    );
    const line = out.trim().split("\n").slice(1)[0]?.trim() ?? "";
    const parts = line.split(/\s+/);
    if (parts.length >= 2) return `PID ${parts[1]}（${parts[0]}）`;
  } catch {
    /* lsof 不可用或无监听者 */
  }
  return "";
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GUI 启动（Finder/Dock）的 App 不继承 shell 的 PATH，导致 spawn node /
 * 探测引擎 CLI 全部 ENOENT。启动早期从用户登录 shell 取一次完整 PATH
 * 合并进 process.env；失败则至少补上常见 Homebrew 目录。
 */
export function ensureGuiPath(): void {
  if (process.env.BOTMAESTRO_GUI_PATH_FIXED === "1") return;
  process.env.BOTMAESTRO_GUI_PATH_FIXED = "1";
  const fallbackDirs = ["/opt/homebrew/bin", "/usr/local/bin"];
  try {
    const shell = process.env.SHELL || "/bin/zsh";
    // 取最后一行：登录/交互 shell 的 rc 文件可能往 stdout 打杂输出
    const out = execFileSync(shell, ["-l", "-i", "-c", "echo $PATH"], {
      encoding: "utf8",
      timeout: 8_000,
    });
    const lines = out.trim().split("\n");
    const p = lines[lines.length - 1]?.trim();
    if (p && p.includes("/")) {
      process.env.PATH = `${p}:${fallbackDirs.join(":")}`;
      return;
    }
  } catch {
    /* shell 查询失败，走 fallback */
  }
  process.env.PATH = `${process.env.PATH}:${fallbackDirs.join(":")}`;
}

/** 常见安装位置的 node 候选（nvm/fnm 取版本号最大的一个）。 */
function nodeCandidates(): string[] {
  const home = homedir();
  const list = [
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
    join(home, ".volta/bin/node"),
  ];
  try {
    const nvmRoot = join(home, ".nvm/versions/node");
    const versions = readdirSync(nvmRoot).sort();
    const latest = versions[versions.length - 1];
    if (latest) list.push(join(nvmRoot, latest, "bin/node"));
  } catch {
    /* no nvm */
  }
  try {
    const fnmRoot = join(home, ".local/share/fnm/node-versions");
    const versions = readdirSync(fnmRoot).sort();
    const latest = versions[versions.length - 1];
    if (latest) list.push(join(fnmRoot, latest, "installation/bin/node"));
  } catch {
    /* no fnm */
  }
  return list;
}

export interface ResolvedNode {
  bin: string;
  /** true = 用 Electron 自带 Node 跑（ELECTRON_RUN_AS_NODE），无外部依赖。 */
  runAsNode: boolean;
}

/**
 * 解析用于 spawn Harness 的 node 可执行文件：
 * 显式指定 → 常见路径探测 → 兜底 process.execPath（Electron 内置 Node）。
 */
export function resolveNodeBin(explicit?: string): ResolvedNode {
  const fromEnv = (explicit ?? process.env.BOTMAESTRO_NODE_BIN ?? "").trim();
  if (fromEnv && existsSync(fromEnv)) return { bin: fromEnv, runAsNode: false };
  for (const p of nodeCandidates()) {
    if (existsSync(p)) return { bin: p, runAsNode: false };
  }
  return { bin: process.execPath, runAsNode: true };
}

/** Poll `GET /health` until `{ ok: true }`, aborted, or timeout. */
export async function waitForHealth(
  options: WaitForHealthOptions,
): Promise<void> {
  const {
    url,
    timeoutMs = 30_000,
    intervalMs = 200,
    fetchImpl = fetch,
    sleep = defaultSleep,
    shouldAbort,
  } = options;
  const aborted = (): boolean => shouldAbort?.() ?? false;
  const healthUrl = url.replace(/\/$/, "") + "/health";
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    if (aborted()) return;
    try {
      const res = await fetchImpl(healthUrl, {
        signal: AbortSignal.timeout(2_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean };
        if (body.ok === true) return;
      }
      lastError = new Error(`health status ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await sleep(intervalMs);
  }

  const detail =
    lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Harness health check timed out after ${timeoutMs}ms (${detail})`);
}

export function spawnHarness(options: HarnessSpawnOptions): ChildProcess {
  const { bin, runAsNode } = resolveNodeBin(options.nodeBin);
  const host = options.host ?? process.env.BOTMAESTRO_HOST ?? "127.0.0.1";
  // 先合并 env（options.env 显式传入优先），端口兜底按合并后的 profile 分流：
  // production（打包版）→ 8799、dev → 8800；显式 BOTMAESTRO_PORT 仍然生效。
  const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...options.env };
  const port = String(
    options.port ??
      Number(
        mergedEnv.BOTMAESTRO_PORT ??
          profileDefaults(resolveProfile(mergedEnv)).port,
      ),
  );

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...options.env,
    BOTMAESTRO_HOST: host,
    BOTMAESTRO_PORT: port,
    BOTMAESTRO_UI_DIST: options.uiDistDir,
    BOTMAESTRO_SERVE_UI: "true",
  };
  if (runAsNode) {
    // Electron 主进程二进制当 Node 用，跑 harness 子进程
    env.ELECTRON_RUN_AS_NODE = "1";
  }
  if (options.dataDir) {
    env.BOTMAESTRO_DATA_DIR = options.dataDir;
  }

  const child = spawn(bin, [options.harnessEntry], {
    env,
    cwd: dirname(options.harnessEntry),
    stdio: options.stdio ?? "inherit",
    windowsHide: true,
  });

  // spawn 失败（ENOENT 等）会触发 'error' 事件：不挂监听会变成
  // 未捕获异常直接崩掉主进程。这里兜底记日志，由 waitForHealth
  // 超时给出用户可读的错误。
  child.on("error", (err) => {
    console.error(`Harness spawn error (${bin}):`, err);
  });

  return child;
}

/** SIGTERM then SIGKILL if the child does not exit. */
export async function stopHarness(
  child: ChildProcess | undefined,
  options: { graceMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  if (!child || child.killed || child.exitCode !== null) return;

  const graceMs = options.graceMs ?? 5_000;
  const sleep = options.sleep ?? defaultSleep;

  await new Promise<void>((resolve) => {
    const onExit = (): void => resolve();
    child.once("exit", onExit);
    try {
      child.kill("SIGTERM");
    } catch {
      child.off("exit", onExit);
      resolve();
      return;
    }

    void (async () => {
      await sleep(graceMs);
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }
      child.off("exit", onExit);
      resolve();
    })();
  });
}
