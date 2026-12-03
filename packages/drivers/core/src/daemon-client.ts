import { connect, type Socket } from "node:net";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import {
  DAEMON_PROTOCOL_VERSION,
  parseDaemonFrame,
  type DaemonFrame,
} from "@botmaestro/protocol";
import { defaultProcessHost, type ProcExit, type ProcHandle, type ProcessHost, type ProcSpec } from "./process-host.js";

/** 请求超时（毫秒）：登录类子命令可能长时间运行，仅约束 daemon 协议本身的响应。 */
const REQ_TIMEOUT_MS = 15_000;

interface Pending {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/** daemon 侧推送的流帧汇聚成可读流（每个 ProcHandle 的 stdout/stderr）。 */
class PushableStream extends Readable {
  private finished = false;
  override _read(): void {}

  pushChunk(base64: string): void {
    if (this.finished) return;
    this.push(Buffer.from(base64, "base64"));
  }

  endStream(): void {
    if (this.finished) return;
    this.finished = true;
    this.push(null);
  }
}

/**
 * DaemonProcessHost（TECH v0.7 §6）：ProcessHost 的 daemon 版实现。
 * 进程真正由 daemon 持有（NDJSON over Unix socket），harness 侧只留句柄；
 * daemon 崩溃后 harness 重启时经 list/replay 对账接回（M3-2 完成对账）。
 * 用 BOTMAESTRO_DAEMON_SOCKET 注入；未设置时工厂回落 InProcessHost。
 */
export class DaemonProcessHost implements ProcessHost {
  private socket: Socket | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly streams = new Map<string, { stdout: PushableStream; stderr: PushableStream }>();
  private readonly exits = new Map<string, (exit: ProcExit) => void>();
  /** 每进程已收到的最大 seq（stream 帧去重 + 重连 replay 起点） */
  private readonly lastSeqByProc = new Map<string, number>();
  private buffer = "";
  private connecting: Promise<void> | null = null;

  constructor(private readonly socketPath: string) {}

  private send(frame: DaemonFrame): void {
    this.socket?.write(`${JSON.stringify(frame)}\n`);
  }

  private request<T>(
    method: "spawn" | "list" | "kill" | "replay" | "stdin",
    params: unknown,
  ): Promise<T> {
    return this.ensureConnected().then(
      () =>
        new Promise<T>((resolve, reject) => {
          const id = randomUUID();
          const timer = setTimeout(() => {
            this.pending.delete(id);
            reject(new Error(`daemon 请求超时：${method}`));
          }, REQ_TIMEOUT_MS);
          timer.unref();
          this.pending.set(id, { resolve: resolve as (r: unknown) => void, reject, timer });
          this.send({
            v: DAEMON_PROTOCOL_VERSION,
            kind: "req",
            id,
            method: method as "spawn",
            params,
          });
        }),
    );
  }

  private ensureConnected(): Promise<void> {
    if (this.socket && !this.socket.destroyed) return Promise.resolve();
    if (this.connecting) return this.connecting;
    const connecting = new Promise<void>((resolve, reject) => {
      const socket = connect(this.socketPath);
      socket.once("connect", () => {
        this.socket = socket;
        resolve();
      });
      socket.once("error", (err: Error) => {
        this.socket = null;
        reject(err);
      });
      socket.on("data", (data: Buffer) => {
        this.buffer += data.toString();
        let idx: number;
        while ((idx = this.buffer.indexOf("\n")) >= 0) {
          const line = this.buffer.slice(0, idx);
          this.buffer = this.buffer.slice(idx + 1);
          this.onFrame(line);
        }
      });
      socket.on("connect", () => {
        // M3-2 重连对账（client 侧）：对每个仍注册的进程，replay 缺口后续流；
        // 若进程在断连期间退出（清单里不在/alive=false），合成退出事件。
        void this.resubscribeAfterReconnect().catch(() => {});
      });
      socket.on("close", () => {
        this.socket = null;
        // 断连：清未决请求；流注册保留（重连后 replay+续流，TECH §6.1）
        for (const [, pending] of this.pending) {
          clearTimeout(pending.timer);
          pending.reject(new Error("daemon 连接已断开"));
        }
        this.pending.clear();
      });
    });
    // 标记已处理避免 unhandledRejection；调用方 await 仍能拿到拒绝
    connecting.catch(() => {});
    connecting.then(
      () => {
        this.connecting = null;
      },
      () => {
        this.connecting = null;
      },
    );
    this.connecting = connecting;
    return connecting;
  }

  private onFrame(line: string): void {
    const frame = parseDaemonFrame(line);
    if (!frame) return;
    if (frame.kind === "res") {
      const pending = this.pending.get(frame.id);
      if (!pending) return;
      this.pending.delete(frame.id);
      clearTimeout(pending.timer);
      if (frame.ok) pending.resolve(frame.result);
      else pending.reject(new Error(frame.error ?? "daemon 请求失败"));
      return;
    }
    if (frame.kind === "stream") {
      const seen = this.lastSeqByProc.get(frame.procId) ?? 0;
      if (frame.seq <= seen) return; // 重连后 replay 与续流可能重叠，按 seq 去重
      this.lastSeqByProc.set(frame.procId, frame.seq);
      const streams = this.streams.get(frame.procId);
      streams?.[frame.fd].pushChunk(frame.data);
      return;
    }
    if (frame.kind === "exit") {
      const streams = this.streams.get(frame.procId);
      streams?.stdout.endStream();
      streams?.stderr.endStream();
      this.streams.delete(frame.procId);
      this.lastSeqByProc.delete(frame.procId);
      const resolveExit = this.exits.get(frame.procId);
      if (resolveExit) {
        this.exits.delete(frame.procId);
        resolveExit({
          code: frame.kind === "exit" ? frame.code : null,
          signal: frame.signal,
        });
      }
    }
  }

  async spawn(spec: ProcSpec): Promise<ProcHandle> {
    const result = await this.request<{ procId: string; pid: number }>("spawn", {
      id: spec.id,
      argv: spec.argv,
      cwd: spec.cwd,
      ...(spec.env ? { env: spec.env } : {}),
      ...(spec.stdin ? { stdin: spec.stdin } : {}),
      purpose: spec.purpose,
      owner: spec.owner ?? `session:${spec.id}`,
    });

    const stdout = new PushableStream();
    const stderr = new PushableStream();
    this.streams.set(result.procId, { stdout, stderr });
    this.lastSeqByProc.set(result.procId, 0);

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
    void exit.catch(() => {});
    void failure.catch(() => {});

    this.exits.set(result.procId, (e) => {
      if (e.signal?.startsWith("SPAWN_ERROR:")) {
        exitReject(new Error(e.signal.slice("SPAWN_ERROR:".length)));
        failureReject(new Error(e.signal.slice("SPAWN_ERROR:".length)));
        return;
      }
      exitResolve({ code: e.code, signal: e.signal });
    });

    const handle: ProcHandle = {
      id: result.procId,
      pid: result.pid,
      stdout,
      stderr,
      exit,
      failure,
      kill: async (sig?: "SIGTERM" | "SIGKILL") => {
        await this.request<{ ok: boolean }>("kill", { procId: result.procId, sig }).catch(() => undefined);
      },
    };
    if (spec.stdin === "pipe") {
      handle.stdin = {
        write: (data: string) => {
          void this.request("stdin", { procId: result.procId, data }).catch(() => undefined);
        },
        end: () => {
          void this.request("stdin", { procId: result.procId, end: true }).catch(() => undefined);
        },
      };
    }
    return handle;
  }

  async list(): Promise<Array<{ id: string; pid: number; purpose: string; owner: string; alive: boolean }>> {
    return this.request("list", {});
  }

  /** 结构化回放（stdout/stderr 分开）；接口约定的 replay() 字符串版由它拼接而来。 */
  async replayChunks(
    procId: string,
    sinceSeq = 0,
  ): Promise<{
    chunks: Array<{ fd: "stdout" | "stderr"; data: string; seq: number }>;
    lastSeq: number;
  } | null> {
    try {
      return await this.request("replay", { procId, sinceSeq });
    } catch (err) {
      if (err instanceof Error && err.message === "session-not-found") return null;
      throw err;
    }
  }

  /** ProcessHost 接口约定：拼接后的最近输出文本；进程不存在返回 null。 */
  async replay(id: string, _maxBytes: number): Promise<string | null> {
    const result = await this.replayChunks(id);
    if (!result) return null;
    return result.chunks.map((c) => Buffer.from(c.data, "base64").toString("utf8")).join("");
  }

  /**
   * 重连后续流（TECH §6.1「先 replay 再续流」）：
   * 对每个仍注册的进程从本地已收 seq 之后拉缺口，再靠 daemon 广播续上；
   * 进程若在断连期间退出，合成 exit（signal=daemon-restart）让等待方结束。
   */
  private async resubscribeAfterReconnect(): Promise<void> {
    for (const procId of [...this.streams.keys()]) {
      try {
        const list = await this.request<Array<{ id: string; alive: boolean }>>("list", {});
        const info = list.find((p) => p.id === procId);
        if (!info || !info.alive) {
          const resolveExit = this.exits.get(procId);
          if (resolveExit) {
            this.exits.delete(procId);
            resolveExit({ code: null, signal: "daemon-restart" });
          }
          const streams = this.streams.get(procId);
          streams?.stdout.endStream();
          streams?.stderr.endStream();
          this.streams.delete(procId);
          this.lastSeqByProc.delete(procId);
          continue;
        }
        const gap = await this.replayChunks(procId, this.lastSeqByProc.get(procId) ?? 0);
        if (!gap) continue;
        for (const chunk of gap.chunks) {
          // 按 seq 去重：续流帧可能已把本地 seq 推高
          const seen = this.lastSeqByProc.get(procId) ?? 0;
          if (chunk.seq <= seen) continue;
          this.lastSeqByProc.set(procId, chunk.seq);
          const streams = this.streams.get(procId);
          streams?.[chunk.fd].pushChunk(chunk.data);
        }
      } catch {
        /* 单进程恢复失败不影响其它 */
      }
    }
  }

  /** 按 procId 直接请求 daemon kill（对账防孤儿用；接口方法只能杀 ProcHandle）。 */
  async killById(procId: string): Promise<boolean> {
    try {
      const result = await this.request<{ ok: boolean }>("kill", { procId, sig: "SIGKILL" });
      return result.ok === true;
    } catch {
      return false;
    }
  }

  async disconnect(): Promise<void> {
    this.socket?.destroy();
    this.socket = null;
  }
}

/**
 * 工厂：BOTMAESTRO_DAEMON_SOCKET 设置时走 DaemonProcessHost，
 * 否则回落进程内宿主（行为与 v0.7 现状等价）。
 */
export function createProcessHost(): ProcessHost {
  const socketPath = process.env.BOTMAESTRO_DAEMON_SOCKET?.trim();
  if (socketPath) {
    return new DaemonProcessHost(socketPath);
  }
  return defaultProcessHost;
}
