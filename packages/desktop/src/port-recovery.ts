/**
 * 一键结束残留 Harness 流程（desktop 侧）：
 * SIGTERM 占用 PID → 轮询端口释放（probeHarnessHealth 连不上即视为释放，
 * 最多 ~5s）→ 进程仍存活且端口仍被占时 SIGKILL 兜底一次 → 再轮询释放。
 *
 * 杀前复核（防 PID 复用误杀）：确认该 PID 仍占用目标端口，且身份仍是
 * 自家 harness（classifyPortOccupier 判定为 botmaestro-harness）。
 * 独立成模块以便单测与 E2E CLI 脚本复用（不依赖 electron）。
 */
import { execFileSync } from "node:child_process";
import { probeHarnessHealth } from "./harness-process.js";
import { classifyPortOccupier, type PortOccupierInfo } from "./port-occupier.js";

export interface TerminateStaleHarnessOptions {
  /** 占用端口的进程 PID（来自 findPortOccupierPid）。 */
  pid: number;
  /** 被占用的端口。 */
  port: number;
  /** Harness 健康探测地址；默认 http://127.0.0.1:<port>。 */
  url?: string;
  /** SIGTERM 后等待端口释放的最长时间，默认 5s。 */
  timeoutMs?: number;
  /** 轮询间隔，默认 250ms。 */
  intervalMs?: number;
  /** 发信号函数（含信号 0 探活），默认 process.kill。 */
  kill?: (pid: number, signal: number | NodeJS.Signals) => void;
  /** 健康探测（返回 true 表示端口上仍有健康实例），默认 probeHarnessHealth。 */
  probe?: (url: string) => Promise<boolean>;
  /** 轮询 sleep，默认真实 setTimeout。 */
  sleep?: (ms: number) => Promise<void>;
  /** 判断 PID 是否仍监听 port（lsof），默认真实实现。 */
  stillOccupies?: (pid: number, port: number) => boolean;
  /** 重新分类占用者（防 PID 复用），默认 classifyPortOccupier。 */
  classify?: (pid: number) => PortOccupierInfo;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function defaultKill(pid: number, signal: number | NodeJS.Signals): void {
  process.kill(pid, signal as NodeJS.Signals);
}

/** 真实 lsof 实现：检查指定 PID 是否仍在监听端口。 */
function defaultStillOccupies(pid: number, port: number): boolean {
  try {
    const out = execFileSync(
      "lsof",
      ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
      { encoding: "utf8", timeout: 5_000 },
    );
    return out
      .split("\n")
      .some((line) => line.trim().split(/\s+/)[1] === String(pid));
  } catch {
    /* lsof 不可用或已无监听者：按「未占用」处理（不误杀，由 probe 再确认） */
    return false;
  }
}

function isProcessAlive(
  pid: number,
  kill: (pid: number, signal: number | NodeJS.Signals) => void,
): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 结束占用端口的残留 Harness 进程并确认端口释放。
 * @returns true = 端口已释放（可安全重启 Harness）；false = 复核未通过或释放失败。
 */
export async function terminateStaleHarness(
  options: TerminateStaleHarnessOptions,
): Promise<boolean> {
  const {
    pid,
    port,
    url = `http://127.0.0.1:${port}`,
    timeoutMs = 5_000,
    intervalMs = 250,
    kill = defaultKill,
    probe = (u: string) => probeHarnessHealth(u),
    sleep = defaultSleep,
    stillOccupies = defaultStillOccupies,
    classify = classifyPortOccupier,
  } = options;

  // 杀前复核：PID 仍占用端口且仍是自家 harness（防 PID 复用误杀）
  if (!stillOccupies(pid, port)) return false;
  if (classify(pid).kind !== "botmaestro-harness") return false;

  const released = async (budgetMs: number): Promise<boolean> => {
    const deadline = Date.now() + budgetMs;
    for (;;) {
      // 端口释放判定：lsof 无该 PID 监听，或 /health 连不上
      if (!stillOccupies(pid, port)) return true;
      if (!(await probe(url))) return true;
      if (Date.now() >= deadline) return false;
      await sleep(intervalMs);
    }
  };

  // 第一轮：SIGTERM 优雅退出
  try {
    kill(pid, "SIGTERM");
  } catch {
    /* ESRCH：进程已退出，落入释放判定 */
  }
  if (await released(timeoutMs)) return true;

  // 第二轮兜底：进程仍存活才 SIGKILL 一次
  if (isProcessAlive(pid, kill)) {
    try {
      kill(pid, "SIGKILL");
    } catch {
      /* already gone */
    }
    if (await released(timeoutMs)) return true;
  }
  return false;
}
