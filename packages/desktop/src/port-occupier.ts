/**
 * 端口占用者身份识别（desktop 侧）：
 * 通过 lsof 查占用进程的 cwd / txt 路径与 ps 的 cmdline，保守判定占用者
 * 是否为「BotMaestro 自家 Harness 残留」。判定必须保守：拿不到证据一律
 * 归为 unknown，绝不能凭「node 命令名」就当自家进程。
 *
 * 独立成模块以便单测与 E2E CLI 脚本复用（main.ts 顶层会执行启动逻辑）。
 */
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";

/** 占用者分类结果。 */
export type PortOccupierKind = "botmaestro-harness" | "foreign" | "unknown";

export interface PortOccupierInfo {
  kind: PortOccupierKind;
  pid: number;
  /** 证据路径（cwd 或 txt 兜底），拿不到时为 undefined。 */
  path?: string;
  /** 证据来源。 */
  evidence?: "cwd" | "txt" | "cmdline";
}

/** 可注入的探测依赖（单测 mock 用），缺省用 lsof / ps 真实实现。 */
export interface OccupierDeps {
  /** 返回 `lsof -nP -iTCP:<port> -sTCP:LISTEN` 输出；失败返回空串。 */
  lsofListenOut?: (port: number) => string;
  /** 返回 `lsof -a -p <pid> -d <fd> -Fn` 输出；失败/无输出返回空串。 */
  lsofFilePathOut?: (pid: number, fd: "cwd" | "txt") => string;
  /** 返回 `ps -p <pid> -o command=` 输出；失败返回空串。 */
  psCommandOut?: (pid: number) => string;
  /** 家目录（判定 ~/.Trash 用），默认 os.homedir()。 */
  homeDir?: string;
}

/** 判定「自家 harness」的路径特征：打包版 Resources/harness 与 dev 仓库路径。 */
const HARNESS_PATH_PATTERNS = [
  "BotMaestro.app/Contents/Resources/harness",
  "packages/harness",
];

function matchesHarnessEvidence(text: string): boolean {
  return HARNESS_PATH_PATTERNS.some((p) => text.includes(p));
}

function defaultLsofListenOut(port: number): string {
  try {
    return execFileSync(
      "lsof",
      ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
      { encoding: "utf8", timeout: 5_000 },
    );
  } catch {
    /* lsof 不可用或无监听者 */
    return "";
  }
}

function defaultLsofFilePathOut(pid: number, fd: "cwd" | "txt"): string {
  try {
    return execFileSync(
      "lsof",
      ["-a", "-p", String(pid), "-d", fd, "-Fn"],
      { encoding: "utf8", timeout: 5_000 },
    );
  } catch {
    /* 沙箱/权限受限或进程已退出：拿不到路径证据 */
    return "";
  }
}

function defaultPsCommandOut(pid: number): string {
  try {
    return execFileSync("ps", ["-p", String(pid), "-o", "command="], {
      encoding: "utf8",
      timeout: 5_000,
    });
  } catch {
    return "";
  }
}

/**
 * 从 `lsof -nP -iTCP:<port> -sTCP:LISTEN` 输出中取第一个监听者的 PID。
 * 输出形如「COMMAND PID USER ...」表头 + 数据行，取数据行第 2 列。
 */
export function findPortOccupierPid(
  port: number,
  deps: Pick<OccupierDeps, "lsofListenOut"> = {},
): number | undefined {
  const out = (deps.lsofListenOut ?? defaultLsofListenOut)(port);
  const line = out.trim().split("\n").slice(1)[0]?.trim() ?? "";
  const parts = line.split(/\s+/);
  const pid = Number(parts[1]);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

/** 从 `lsof -Fn` 输出中提取路径（以 n 开头的行），并去掉「(deleted)」标记后缀。 */
function extractPathFromFnOutput(out: string): string | undefined {
  for (const raw of out.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("n")) continue;
    const p = line.slice(1).trim();
    if (!p) continue;
    return p.replace(/ \(deleted\)$/i, "");
  }
  return undefined;
}

/**
 * 识别占用端口（或指定 PID）的进程身份：
 * - 路径（cwd 优先，txt 兜底）或 cmdline 命中 harness 特征 → botmaestro-harness；
 * - 有路径证据但未命中 → foreign；
 * - 无任何证据（lsof/ps 沙箱受限、进程已退出等）→ unknown。
 */
export function classifyPortOccupier(
  pid: number,
  deps: OccupierDeps = {},
): PortOccupierInfo {
  const lsofFilePathOut = deps.lsofFilePathOut ?? defaultLsofFilePathOut;
  const psCommandOut = deps.psCommandOut ?? defaultPsCommandOut;

  let path: string | undefined;
  let evidence: PortOccupierInfo["evidence"];
  for (const fd of ["cwd", "txt"] as const) {
    const p = extractPathFromFnOutput(lsofFilePathOut(pid, fd));
    if (p) {
      path = p;
      evidence = fd;
      break;
    }
  }

  const cmdline = psCommandOut(pid).trim() || undefined;
  if (cmdline && matchesHarnessEvidence(cmdline)) {
    return {
      kind: "botmaestro-harness",
      pid,
      path: path ?? cmdline,
      evidence: path ? evidence : "cmdline",
    };
  }
  if (path && matchesHarnessEvidence(path)) {
    return { kind: "botmaestro-harness", pid, path, evidence };
  }
  if (path) {
    return { kind: "foreign", pid, path, evidence };
  }
  // 无路径证据：即便 cmdline 存在但不命中特征，也不能断言是外部进程
  return { kind: "unknown", pid };
}

/**
 * 家目录折叠：路径位于 homeDir 下时前缀替换为 ~（弹窗展示与 Trash 判定共用）。
 */
function foldHomePath(path: string, homeDir: string): string {
  return homeDir && path.startsWith(homeDir) ? `~${path.slice(homeDir.length)}` : path;
}

/**
 * 路径是否位于废纸篓（`~/.Trash/…`）：家目录折叠后判定，兼容家目录缺失时
 * 已是 `/.Trash/…` 的写法。Windows 回收站（$Recycle.Bin）暂不覆盖。
 */
export function isTrashedPath(path: string, homeDir: string = homedir()): boolean {
  const p = foldHomePath(path, homeDir);
  return p.startsWith("~/.Trash/") || p.startsWith("/.Trash/");
}

/**
 * 是否「无需询问用户，直接结束占用者」：
 * 仅当占用者是自家 Harness 残留、且**真实的路径证据**（cwd / txt）位于废纸篓
 * —— 这类残渣来自已删除的旧版本 App，清理它不会影响用户正在运行的程序。
 *
 * 其余一律 false，保持现有弹窗确认流程：
 * - 非 Trash 的自家 harness（可能是正在跑的新实例）；
 * - foreign / unknown；
 * - 只有 cmdline 证据（cmdline 里的 Trash 字样可能只是启动时的旧路径，不足为凭）。
 */
export function shouldAutoCleanOccupier(
  info: PortOccupierInfo,
  homeDir: string = homedir(),
): boolean {
  if (info.kind !== "botmaestro-harness") return false;
  if (info.evidence !== "cwd" && info.evidence !== "txt") return false;
  const path = info.path?.trim();
  if (!path) return false;
  return isTrashedPath(path, homeDir);
}

/**
 * 弹窗用的路径摘要：家目录折叠为 ~；~/.Trash 开头特别注明
 * 「已删除的旧版本残留」；过长路径截断保留尾部。
 */
export function summarizeOccupierPath(
  path: string,
  homeDir: string = homedir(),
): string {
  let p = foldHomePath(path, homeDir);
  const isTrash = isTrashedPath(path, homeDir);
  if (p.length > 80) p = `…${p.slice(-77)}`;
  return isTrash ? `${p}（已删除的旧版本残留）` : p;
}
