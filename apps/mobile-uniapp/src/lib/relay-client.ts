import {
  RuntimeEventSchema,
  isSealedBox,
  openJson,
  parseRelayFrame,
  rpcParamsAad,
  rpcResultAad,
  runtimeAad,
  sealJson,
  type RelayEnvelope,
  type RuntimeEvent,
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
 * uni SocketTask 的最小接口（App / H5 / 小程序端统一）。
 * 与浏览器 WebSocket 事件模型一一对应，方便移植原有逻辑。
 */
interface WsLike {
  send(data: string): void;
  close(): void;
  onOpen(cb: () => void): void;
  onMessage(cb: (data: string) => void): void;
  onClose(cb: () => void): void;
  onError(cb: () => void): void;
}

function createSocket(url: string): WsLike {
  // H5：不传 success/fail 时 connectSocket 只返回 Promise<{errMsg}>，没有 onOpen。
  // 带上回调才会同步返回 SocketTask（App 端本来就是 SocketTask）。
  const task = uni.connectSocket({
    url,
    multiple: true,
    success() {},
    fail() {},
  }) as unknown as {
    send(option: { data: string }): void;
    close(option?: Record<string, unknown>): void;
    onOpen(cb: () => void): void;
    onMessage(cb: (res: { data?: unknown }) => void): void;
    onClose(cb: () => void): void;
    onError(cb: () => void): void;
  };
  if (
    typeof task.onOpen !== "function" ||
    typeof task.onMessage !== "function" ||
    typeof task.onClose !== "function" ||
    typeof task.onError !== "function" ||
    typeof task.send !== "function"
  ) {
    throw new Error("connectSocket 未返回 SocketTask");
  }
  return {
    send: (data) => task.send({ data }),
    close: () => {
      try {
        task.close({});
      } catch {
        /* ignore */
      }
    },
    onOpen: (cb) => task.onOpen(() => cb()),
    onMessage: (cb) =>
      task.onMessage((res) => {
        const data: unknown = (res as { data?: unknown }).data;
        if (typeof data === "string") cb(data);
      }),
    onClose: (cb) => task.onClose(() => cb()),
    onError: (cb) => task.onError(() => cb()),
  };
}

/**
 * 手机端 WSS 客户端（TECH §2.4，uniapp 移植版）：
 * - 首帧 mobile.hello 鉴权；
 * - RPC 请求/响应按 id 关联；
 * - runtime / presence / mobile.ready 帧回调给 store；
 * - 断线指数退避重连（1s→30s 封顶），重连成功后回调 onReady 供上层补订 events.subscribe。
 */
export class MobileRelayClient {
  private ws: WsLike | null = null;
  private readonly pending = new Map<string, PendingRpc>();
  private backoffMs = BACKOFF_INITIAL_MS;
  private stopped = true;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private token: string | null = null;
  private contentKey: string | null = null;
  private deviceId = "";
  private rpcSeq = 0;

  constructor(private readonly relayUrl: string) {}

  onFrame: ((frame: RelayEnvelope) => void) | null = null;
  onStatus: ((status: MobileConnectionStatus) => void) | null = null;
  /** 鉴权成功（mobile.ready）或重连恢复后触发：上层在此补发 events.subscribe。 */
  onReady: (() => void) | null = null;
  /** 鉴权失败（UNAUTHORIZED）：上层清 token 回配对页。 */
  onUnauthorized: (() => void) | null = null;

  connect(token: string, contentKey: string | undefined, deviceId: string): void {
    this.token = token;
    this.contentKey = contentKey || null;
    this.deviceId = deviceId;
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
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    this.onStatus?.("offline");
  }

  isConnected(): boolean {
    return this.ws !== null && this.opened;
  }

  private opened = false;

  /** 发送 RPC；未连接或超时（20s）抛错。有内容密钥时参数密封。 */
  async rpc(method: string, params: unknown): Promise<unknown> {
    const ws = this.ws;
    if (!ws || !this.opened) {
      throw new Error("云端未连接，请稍后再试");
    }
    if (!this.contentKey || !this.deviceId) {
      throw new Error("缺少加密密钥，请重新配对");
    }
    const id = `rpc-${Date.now()}-${this.rpcSeq++}`;
    const wireParams = await sealJson(
      this.contentKey,
      params,
      rpcParamsAad(method, id, this.deviceId),
    );
    const frame = { v: 1, kind: "rpc", id, method, params: wireParams };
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
    let ws: WsLike;
    try {
      ws = createSocket(this.relayUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.opened = false;

    ws.onOpen(() => {
      ws.send(JSON.stringify({ v: 1, kind: "mobile.hello", token: this.token }));
    });

    ws.onMessage((raw) => {
      const frame = parseRelayFrame(raw);
      if (!frame) return;

      if (frame.kind === "rpc.result") {
        const pending = this.pending.get(frame.id);
        if (pending) {
          clearTimeout(pending.timer);
          this.pending.delete(frame.id);
          if (frame.ok) void this.resolveResult(frame.id, pending, frame.result);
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
        this.opened = true;
        this.onStatus?.("online");
        this.backoffMs = BACKOFF_INITIAL_MS;
        // M2：把 mobile.ready 的绑定信息与在线标志回传上层
        this.onFrame?.(frame);
        this.onReady?.();
        return;
      }

      if (frame.kind === "presence") {
        this.onFrame?.(frame);
        return;
      }
      if (frame.kind === "runtime") {
        void this.emitRuntime(frame);
      }
    });

    ws.onClose(() => {
      if (this.ws === ws) {
        this.ws = null;
        this.opened = false;
      }
      if (!this.stopped) this.scheduleReconnect();
    });

    ws.onError(() => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    });
  }

  private async resolveResult(
    id: string,
    pending: PendingRpc,
    result: unknown,
  ): Promise<void> {
    try {
      if (!this.contentKey || !this.deviceId || !isSealedBox(result)) {
        pending.reject(new Error("电脑端响应未加密，请重新配对"));
        return;
      }
      pending.resolve(
        await openJson(this.contentKey, result, rpcResultAad(id, this.deviceId)),
      );
    } catch {
      pending.reject(new Error("无法解密电脑端响应，请重新配对"));
    }
  }

  private async emitRuntime(frame: Extract<RelayEnvelope, { kind: "runtime" }>): Promise<void> {
    if (!this.contentKey || !this.deviceId || !isSealedBox(frame.event)) return;
    try {
      const event = RuntimeEventSchema.parse(
        await openJson(
          this.contentKey,
          frame.event,
          runtimeAad(this.deviceId, frame.sessionId, frame.sseId),
        ),
      ) as RuntimeEvent;
      this.onFrame?.({ ...frame, event });
    } catch {
      /* 别的手机的密钥、过期帧或损坏：丢掉，避免把密文当对话渲染 */
    }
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
