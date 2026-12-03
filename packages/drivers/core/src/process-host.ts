import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";

/**
 * ProcessHost 接口抽象（TECH v0.7 §2）：进程生命周期统一宿主，
 * 是后续 daemon 拆分（M3）的最大前置。v0.7 提供 InProcessHost（行为与现状等价），
 * M3 换成 DaemonProcessHost 时 drivers 无需感知。
 */

export type ProcSpec = {
  /** 全局唯一，记入 transcript */
  id: string;
  /** 永远不经 shell */
  argv: string[];
  cwd: string;
  /**
   * 归属会话（M3-2 对账依据）：daemon 模式下 owner 无会话认领的进程会被 kill
   * 防孤儿。turn 类 spawn 传 ctx.threadId；probe/usage/login 类缺省由宿主兜底。
   */
  owner?: string;
  /** 账号/服务商注入走这里（M2） */
  env?: Record<string, string>;
  /** 子进程 stdin 形态；默认 "ignore"（与历史 runCapture/turn 行为一致），需要写 stdin 的引擎传 "pipe"。 */
  stdin?: "ignore" | "pipe";
  purpose: "turn" | "probe" | "usage" | "login";
};

export type ProcExit = { code: number | null; signal: string | null };

export type ProcHandle = {
  id: string;
  pid: number;
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  /** 仅 spec.stdin === "pipe" 时存在；end() 关闭 stdin（EOF），dsh 等以 stdin 读任务文本的引擎依赖它。 */
  stdin?: { write(data: string): void; end(): void };
  /** 进程 close 时 resolve；spawn 失败（ENOENT 等）时 reject（对应 child 'error'）。 */
  exit: Promise<ProcExit>;
  /** spawn 失败的错误；正常生命周期保持 pending。 */
  failure: Promise<Error>;
  /** 发送信号并等待被内核接受；等价于 child.kill(sig)。 */
  kill(sig?: "SIGTERM" | "SIGKILL"): Promise<void>;
};

export interface ProcessHost {
  spawn(spec: ProcSpec): Promise<ProcHandle>;
  list(): Promise<Array<{ id: string; pid: number; purpose: string; alive: boolean }>>;
  /** 最近输出环形缓冲，供重连回放（daemon 版必需，进程内版可为空实现）。 */
  replay(id: string, maxBytes: number): Promise<string | null>;
}

/**
 * v0.7 提供的进程内宿主：直接包装 node child_process，行为与现状等价。
 * M3 的 DaemonProcessHost 实现同一接口（输出经 NDJSON socket，replay 走环形缓冲）。
 */
export class InProcessHost implements ProcessHost {
  private readonly children = new Map<string, { child: ChildProcess; purpose: string }>();

  async spawn(spec: ProcSpec): Promise<ProcHandle> {
    const child = spawn(spec.argv[0]!, spec.argv.slice(1), {
      cwd: spec.cwd,
      shell: false,
      env: spec.env ?? process.env,
      stdio: [spec.stdin ?? "ignore", "pipe", "pipe"],
    });
    this.children.set(spec.id, { child, purpose: spec.purpose });
    child.once("close", () => this.children.delete(spec.id));

    let exitResolve!: (exit: ProcExit) => void;
    let exitReject!: (err: Error) => void;
    const exit = new Promise<ProcExit>((resolve, reject) => {
      exitResolve = resolve;
      exitReject = reject;
    });
    let failureReject!: (err: Error) => void;
    const failure = new Promise<Error>((_resolve, reject) => {
      failureReject = reject;
    });
    // 防止无人 await 时触发 unhandledRejection；await 它们仍能拿到错误。
    void exit.catch(() => {});
    void failure.catch(() => {});

    child.once("error", (err: Error) => {
      exitReject(err);
      failureReject(err);
    });
    child.once("close", (code, signal) => {
      exitResolve({ code, signal: signal ?? null });
    });

    const handle: ProcHandle = {
      id: spec.id,
      pid: child.pid ?? -1,
      stdout: child.stdout!,
      stderr: child.stderr!,
      exit,
      failure,
      kill: (sig) =>
        new Promise((resolve) => {
          try {
            child.kill(sig ?? "SIGTERM");
          } catch {
            // 进程可能已退出，忽略
          }
          resolve();
        }),
    };
    if ((spec.stdin ?? "ignore") === "pipe") {
      handle.stdin = {
        write: (data: string) => {
          child.stdin?.write(data);
        },
        end: () => {
          child.stdin?.end();
        },
      };
    }
    return handle;
  }

  async list(): Promise<Array<{ id: string; pid: number; purpose: string; alive: boolean }>> {
    return [...this.children.entries()].map(([id, { child, purpose }]) => ({
      id,
      pid: child.pid ?? -1,
      purpose,
      alive: child.exitCode === null && !child.killed,
    }));
  }

  /** 进程内版为空实现（输出本就在内存流里），daemon 版必需。 */
  async replay(_id: string, _maxBytes: number): Promise<string | null> {
    return null;
  }
}

/** 进程共享默认宿主；drivers 未显式注入时使用。 */
export const defaultProcessHost: ProcessHost = new InProcessHost();

/** 生成全局唯一的 ProcSpec id。 */
export function nextProcId(prefix: string): string {
  return `${prefix}:${randomUUID()}`;
}
