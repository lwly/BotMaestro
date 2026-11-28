import {
  parseRelayFrame,
  type RelayEnvelope,
} from "@botmaestro/protocol";

export type MobileConnectionStatus = "online" | "reconnecting" | "offline";

const BACKOFF_INITIAL_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
const RPC_TIMEOUT_MS = 20_000;

interface PendingRpc {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * 手机端 WSS 客户端（TECH §2.4）：
 * - 首帧 mobile.hello 鉴权；
 * - RPC 请求/响应按 id 关联；
 * - runtime / presence / mobile.ready 帧回调给 store；
 * - 断线指数退避重连（1s→30s 封顶），重连成功后回调 onReady 供上层补订 events.subscribe。
 */
export class MobileRelayClient {
  private ws: WebSocket | null = null;
  private readonly pending = new Map<string, PendingRpc>();
  private backoffMs = BACKOFF_INITIAL_MS;
  private stopped = true;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private token: string | null = null;
  private rpcSeq = 0;

  constructor(private readonly relayUrl: string) {}

  onFrame: ((frame: RelayEnvelope) => void) | null = null;
  onStatus: ((status: MobileConnectionStatus) => void) | null = null;
  /** 鉴权成功（mobile.ready）或重连恢复后触发：上层在此补发 events.subscribe。 */
  onReady: (() => void) | null = null;
  /** 鉴权失败（UNAUTHORIZED）：上层清 token 回配对页。 */
  onUnauthorized: (() => void) | null = null;

  connect(token: string): void {
    this.token = token;
    this.stopped = false;
    this.open();
  }

  disconnect(): void {
    this.stopped = true;
    this.token = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("连接已断开"));
    }
    this.pending.clear();
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this.onStatus?.("offline");
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** 发送 RPC；未连接或超时（20s）抛错。 */
  rpc(method: string, params: unknown): Promise<unknown> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("云端未连接，请稍后再试"));
    }
    const id = `rpc-${Date.now()}-${this.rpcSeq++}`;
    const frame = { v: 1, kind: "rpc", id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("请求超时"));
      }, RPC_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify(frame));
    });
  }

  // ── 内部 ───────────────────────────────────────────────────────

  private open(): void {
    if (this.stopped || !this.token) return;
    this.onStatus?.(this.backoffMs === BACKOFF_INITIAL_MS ? "offline" : "reconnecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.relayUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({ v: 1, kind: "mobile.hello", token: this.token }),
      );
    };

    ws.onmessage = (ev: WebSocketMessageEvent) => {
      const raw = typeof ev.data === "string" ? ev.data : "";
      const frame = parseRelayFrame(raw);
      if (!frame) return;

      if (frame.kind === "rpc.result") {
        const pending = this.pending.get(frame.id);
        if (pending) {
          clearTimeout(pending.timer);
          this.pending.delete(frame.id);
          if (frame.ok) pending.resolve(frame.result);
          else
            pending.reject(
              new Error(frame.error?.message ?? "请求失败"),
            );
        }
        if (frame.id === "" && frame.error?.code === "UNAUTHORIZED") {
          this.onUnauthorized?.();
        }
        return;
      }

      if (frame.kind === "mobile.ready") {
        this.onStatus?.("online");
        this.backoffMs = BACKOFF_INITIAL_MS;
        // M2：把 mobile.ready 的绑定信息与在线标志回传上层
        this.onFrame?.(frame);
        this.onReady?.();
        return;
      }

      if (frame.kind === "runtime" || frame.kind === "presence") {
        this.onFrame?.(frame);
      }
    };

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (!this.stopped) this.scheduleReconnect();
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.onStatus?.("reconnecting");
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, BACKOFF_MAX_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }
}
