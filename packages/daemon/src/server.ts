import { spawn, type ChildProcess } from "node:child_process";
import { connect, createServer, type Server, type Socket } from "node:net";
import { chmod, mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import {
  DAEMON_PROTOCOL_VERSION,
  DaemonProcSpecSchema,
  parseDaemonFrame,
  type DaemonFrame,
  type DaemonProcInfo,
} from "@botmaestro/protocol";
import { OutputRing, type RingChunk } from "./ring.js";

/** 单进程输出环形缓冲默认 1 MiB（重连回放足够，内存可控）。 */
const RING_BYTES_DEFAULT = 1_048_576;

interface ManagedProc {
  spec: { id: string; purpose: string; owner: string };
  child: ChildProcess;
  ring: OutputRing;
  alive: boolean;
  /** 退出时间；环形缓冲保留一段时间供重连回放，超时后清理 */
  exitedAt?: number;
}

/** 已退出进程的缓冲保留时长（重连回放窗口）。 */
const RETAIN_MS = 5 * 60_000;

/**
 * daemon 服务端（TECH v0.7 §6）：持有全部 CLI 进程与输出环形缓冲，
 * NDJSON over Unix socket。方法最小集 spawn/list/kill/replay；
 * spawn 即自动 attach（stream/exit 帧广播给全部连接，v0.7 骨架单 harness 使用）。
 */
export class DaemonServer {
  private readonly server: Server;
  private readonly procs = new Map<string, ManagedProc>();
  private readonly connections = new Set<Socket>();

  constructor(
    private readonly socketPath: string,
    private readonly ringBytes = RING_BYTES_DEFAULT,
  ) {
    this.server = createServer((socket) => this.onConnection(socket));
  }

  /**
   * 监听 Unix socket。两个防护：
   * 1. 权限窗口：socket 所在目录先 chmod 0700，listen 到 chmod 0600 之间的
   *    窗口期其它用户也无法穿越目录触达 socket 文件。
   * 2. 抢占防护：不无条件 rm 旧 socket——先尝试直接 bind（EADDRINUSE 时
   *    探测对端是否存活）：存活 daemon 仍持有时拒绝顶掉（throw），
   *    只有确认是陈旧 socket（ECONNREFUSED/ENOENT）才 rm 重试。
   *    直接 bind 优先还能关掉「双实例同时启动」的竞态：先绑成功者即占用，
   *    后到者 EADDRINUSE 探测时前者已可连接，必然拒绝而非互删。
   */
  async listen(): Promise<void> {
    const dir = dirname(this.socketPath);
    await mkdir(dir, { recursive: true });
    if (process.platform !== "win32") {
      await chmod(dir, 0o700).catch(() => {});
    }
    try {
      await this.bindOnce();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
      if (await probeSocketAlive(this.socketPath)) {
        throw new Error(
          `daemon socket 已被存活实例占用（${this.socketPath}），拒绝抢占；` +
            `请先停掉旧实例或复用其连接`,
          { cause: err },
        );
      }
      // 陈旧 socket（进程已死）：安全清理后重试一次，二次失败直接抛
      await rm(this.socketPath, { force: true }).catch(() => {});
      await this.bindOnce();
    }
    if (process.platform !== "win32") {
      await chmod(this.socketPath, 0o600);
    }
  }

  private bindOnce(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => {
        reject(err);
      };
      this.server.once("error", onError);
      this.server.listen(this.socketPath, () => {
        this.server.removeListener("error", onError);
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    // 关停时杀掉全部托管进程，不留孤儿
    for (const proc of this.procs.values()) {
      if (proc.alive) {
        try {
          proc.child.kill("SIGKILL");
        } catch {
          /* 已退出 */
        }
      }
    }
    for (const socket of this.connections) {
      try {
        socket.destroy();
      } catch {
        /* 忽略 */
      }
    }
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
    await rm(this.socketPath, { force: true }).catch(() => {});
  }

  private onConnection(socket: Socket): void {
    this.connections.add(socket);
    let buffer = "";
    socket.on("data", (data: Buffer) => {
      buffer += data.toString();
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        this.onLine(socket, line);
      }
    });
    socket.on("error", () => this.connections.delete(socket));
    socket.on("close", () => this.connections.delete(socket));
  }

  private onLine(socket: Socket, line: string): void {
    const frame = parseDaemonFrame(line);
    if (!frame || frame.kind !== "req") return;
    void this.dispatch(socket, frame);
  }

  private async dispatch(socket: Socket, frame: Extract<DaemonFrame, { kind: "req" }>): Promise<void> {
    try {
      const result = await this.handle(frame.method, frame.params);
      this.send(socket, { v: DAEMON_PROTOCOL_VERSION, kind: "res", id: frame.id, ok: true, result });
    } catch (err) {
      this.send(socket, {
        v: DAEMON_PROTOCOL_VERSION,
        kind: "res",
        id: frame.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handle(
    method: "spawn" | "list" | "kill" | "replay" | "stdin",
    params: unknown,
  ): Promise<unknown> {
    switch (method) {
      case "spawn": {
        const parsed = DaemonProcSpecSchema.safeParse(params);
        if (!parsed.success) {
          throw new Error("spawn 参数非法");
        }
        const spec = parsed.data;
        return this.spawnProc(spec);
      }
      case "list":
        return this.listProcs();
      case "kill": {
        const { procId, sig } = (params ?? {}) as { procId?: string; sig?: "SIGTERM" | "SIGKILL" };
        if (!procId) throw new Error("kill 需要 procId");
        return this.killProc(procId, sig ?? "SIGTERM");
      }
      case "replay": {
        const { procId, sinceSeq } = (params ?? {}) as { procId?: string; sinceSeq?: number };
        if (!procId) throw new Error("replay 需要 procId");
        const proc = this.procs.get(procId);
        if (!proc) throw new Error("session-not-found");
        const chunks = proc.ring.replay(sinceSeq ?? 0);
        return {
          procId,
          chunks: chunks.map((c) => ({
            fd: c.fd,
            data: Buffer.from(c.data, "utf8").toString("base64"),
            seq: c.seq,
          })),
          lastSeq: proc.ring.lastSeq,
        };
      }
      case "stdin": {
        const { procId, data, end } = (params ?? {}) as { procId?: string; data?: string; end?: boolean };
        if (!procId) throw new Error("stdin 需要 procId");
        const proc = this.procs.get(procId);
        if (!proc || !proc.alive) throw new Error("session-not-found");
        if (data !== undefined) proc.child.stdin?.write(data);
        if (end === true) proc.child.stdin?.end();
        return { ok: true };
      }
    }
  }

  private spawnProc(spec: { id: string; purpose: string; owner: string; argv: string[]; cwd: string; env?: Record<string, string>; stdin?: "ignore" | "pipe" }): unknown {
    if (this.procs.has(spec.id)) {
      throw new Error(`procId 已存在：${spec.id}`);
    }
    const child = spawn(spec.argv[0]!, spec.argv.slice(1), {
      cwd: spec.cwd,
      shell: false,
      env: spec.env ?? process.env,
      stdio: [spec.stdin ?? "ignore", "pipe", "pipe"],
    });
    const ring = new OutputRing(this.ringBytes);
    const managed: ManagedProc = { spec, child, ring, alive: true };
    this.procs.set(spec.id, managed);
    child.once("close", () => {
      managed.alive = false;
      managed.exitedAt = Date.now();
    });

    const wireChunk = (fd: "stdout" | "stderr", stream: NodeJS.ReadableStream | null): void => {
      stream?.on("data", (data: Buffer) => {
        const chunk: RingChunk = ring.push(fd, data.toString());
        this.broadcast({
          v: DAEMON_PROTOCOL_VERSION,
          kind: "stream",
          procId: spec.id,
          seq: chunk.seq,
          fd,
          data: Buffer.from(chunk.data, "utf8").toString("base64"),
        });
      });
    };
    wireChunk("stdout", child.stdout);
    wireChunk("stderr", child.stderr);

    child.once("close", (code, signal) => {
      this.broadcast({
        v: DAEMON_PROTOCOL_VERSION,
        kind: "exit",
        procId: spec.id,
        code: code ?? null,
        signal: signal ?? null,
      });
    });
    child.once("error", (err: Error) => {
      this.broadcast({
        v: DAEMON_PROTOCOL_VERSION,
        kind: "exit",
        procId: spec.id,
        code: null,
        signal: `SPAWN_ERROR:${err.message}`,
      });
      managed.alive = false;
      managed.exitedAt = Date.now();
    });

    return { procId: spec.id, pid: child.pid ?? -1 };
  }

  private listProcs(): DaemonProcInfo[] {
    const now = Date.now();
    // 超过保留期的已退出进程从清单与缓冲中清理
    for (const [id, proc] of this.procs) {
      if (!proc.alive && proc.exitedAt !== undefined && now - proc.exitedAt > RETAIN_MS) {
        this.procs.delete(id);
      }
    }
    return [...this.procs.values()].map((proc) => ({
      id: proc.spec.id,
      pid: proc.child.pid ?? -1,
      purpose: proc.spec.purpose,
      owner: proc.spec.owner,
      alive: proc.alive,
    }));
  }

  private killProc(procId: string, sig: "SIGTERM" | "SIGKILL"): { ok: boolean } {
    const proc = this.procs.get(procId);
    if (!proc || !proc.alive) return { ok: false };
    try {
      proc.child.kill(sig);
    } catch {
      /* 已退出 */
    }
    return { ok: true };
  }

  private broadcast(frame: DaemonFrame): void {
    const line = `${JSON.stringify(frame)}\n`;
    for (const socket of this.connections) {
      try {
        socket.write(line);
      } catch {
        /* 断连由 close 事件清理 */
      }
    }
  }

  private send(socket: Socket, frame: DaemonFrame): void {
    try {
      socket.write(`${JSON.stringify(frame)}\n`);
    } catch {
      /* 断连 */
    }
  }
}

/** 探测 socket 对端是否存活：能连上即视为有存活实例在监听。 */
function probeSocketAlive(socketPath: string, timeoutMs = 1_000): Promise<boolean> {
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
