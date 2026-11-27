import { spawn } from "node:child_process";

export interface RunCaptureOptions {
  /** 整体硬超时（毫秒），超时后 SIGKILL 并以 ETIMEDOUT/"probe timeout" 拒绝。默认 15000。 */
  timeoutMs?: number;
  /**
   * 空闲判定（毫秒）：一旦已有非空输出，若连续 idleMs 没有新输出，
   * 视为结果已完整，SIGKILL 进程并提前 resolve。默认 2000。
   *
   * 背景：部分 CLI（如 Cursor agent）打印完结果后仍会因后台请求挂起
   * 约 30 秒才退出，若死等进程 close 会误报 "probe timeout"。
   * 仅适用于一次性探测/列表类命令，不要用于流式交互命令。
   */
  idleMs?: number;
}

/**
 * 运行一次性 CLI 命令并合并捕获 stdout/stderr。
 *
 * resolve 条件（先到先得）：
 * 1. 进程 close 且（退出码为 0 或已有输出）；
 * 2. 已有非空输出且输出流空闲超过 idleMs（进程未退出的挂起场景）。
 *
 * reject 条件：spawn 失败、硬超时（ETIMEDOUT）、close 时无输出且退出码非 0。
 */
export function runCapture(
  bin: string,
  args: string[],
  options: RunCaptureOptions = {},
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const idleMs = options.idleMs ?? 2_000;

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let settled = false;
    let idleTimer: NodeJS.Timeout | null = null;

    const killChild = (): void => {
      try {
        child.kill("SIGKILL");
      } catch {
        // 进程可能已退出，忽略
      }
    };

    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      if (idleTimer) clearTimeout(idleTimer);
      fn();
    };

    const hardTimer = setTimeout(() => {
      finish(() => {
        killChild();
        reject(Object.assign(new Error("probe timeout"), { code: "ETIMEDOUT" }));
      });
    }, timeoutMs);

    const armIdleTimer = (): void => {
      if (out.length === 0) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        finish(() => {
          killChild();
          resolve(out);
        });
      }, idleMs);
      idleTimer.unref();
    };

    child.stdout.on("data", (c: Buffer) => {
      out += c.toString();
      armIdleTimer();
    });
    child.stderr.on("data", (c: Buffer) => {
      out += c.toString();
      armIdleTimer();
    });

    child.on("error", (err: Error) => {
      finish(() => reject(err));
    });

    child.on("close", (code: number | null) => {
      finish(() => {
        if (code === 0 || out) resolve(out);
        else reject(new Error(`exit ${code}`));
      });
    });
  });
}
