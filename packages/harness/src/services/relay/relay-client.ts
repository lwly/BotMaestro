import {
  PairingCodeSchema,
  makeRelayFrame,
  parseRelayFrame,
  type PairingCreatedFrame,
  type QrPayload,
  type RelayEnvelope,
  type RelayError as RelayErrorShape,
  type RpcFrame,
  type RpcResultFrame,
  type RuntimeEvent,
  type RuntimeForwardFrame,
} from "@botmaestro/protocol";
import WebSocket from "ws";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../../http/middleware/error-handler.js";
import {
  loadRelayCredentials,
  newRelayCredentials,
  saveRelayCredentials,
  type RelayCredentials,
} from "../../persistence/relay-credentials.js";
import { EventForwarder } from "./event-forwarder.js";
import { RpcHandlers } from "./rpc-handlers.js";

export type RelayClientStatus =
  | "disabled"
  | "connecting"
  | "online"
  | "reconnecting";

const BACKOFF_INITIAL_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
const HEARTBEAT_MS = 30_000;
const PAIRING_TTL_MS = 5 * 60 * 1000;

/**
 * 电脑端 Relay Client（TECH §1.3）：主动连出 WSS 云端（8799 不对外），
 * 断线指数退避重连（1s→2s→…→30s 封顶），心跳保活。
 * 职责：desktop.hello 鉴权、RPC 分发（RpcHandlers）、RuntimeEvent 透传（EventForwarder）、配对码生成。
 */
export class RelayClient {
  private ws: WebSocket | null = null;
  private credentials: RelayCredentials | null = null;
  private statusValue: RelayClientStatus = "disabled";
  private backoffMs = BACKOFF_INITIAL_MS;
  private stopped = true;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private forwarder: EventForwarder | null = null;
  private readonly handlers: RpcHandlers;

  constructor(private readonly ctx: AppContext) {
    this.handlers = new RpcHandlers(ctx, (sessionId, sseId, event) => {
      this.forwardRuntime(sessionId, sseId, event);
    });
  }

  get status(): RelayClientStatus {
    return this.statusValue;
  }

  get deviceId(): string | null {
    return this.credentials?.deviceId ?? null;
  }

  get relayUrl(): string | null {
    return this.credentials?.relayUrl ?? null;
  }

  /** 启动：加载/自动 provisioning 凭据 → 连接；幂等。 */
  async start(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    // 云端地址：settings.json 覆盖优先，否则 env/默认（config.relayUrl）
    const effectiveUrl = await this.ctx.settings.getRelayUrl();
    this.credentials =
      (await loadRelayCredentials()) ?? newRelayCredentials(effectiveUrl);
    // 凭据里的 relayUrl 以当前配置为准（设置/env 变更后无需清凭据）
    this.credentials = { ...this.credentials, relayUrl: effectiveUrl };
    await saveRelayCredentials(this.credentials);

    this.forwarder = new EventForwarder(this.ctx.hub, (outbound) => {
      // 全局事件（如 engine.unavailable 无 threadId）暂不下发手机
      if (!outbound.threadId) return;
      this.forwardRuntime(outbound.threadId, outbound.sseId, outbound);
    });
    this.forwarder.start();

    this.connect();
  }

  /** 关闭：停止重连、摘除事件 tap、断开连接。 */
  async stop(): Promise<void> {
    this.stopped = true;
    this.statusValue = "disabled";
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.forwarder?.stop();
    this.forwarder = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      await new Promise<void>((resolve) => {
        ws.once("close", resolve);
        try {
          ws.close();
        } catch {
          resolve();
        }
        setTimeout(resolve, 1_000).unref();
      });
    }
  }

  /**
   * 运行时切换云端地址（设置页修改后调用）：更新凭据并立即重连。
   * 鉴权失败（desktop.ready !ok）会置 disabled，此时改址重连可恢复。
   */
  async applyUrl(url: string): Promise<void> {
    if (!this.credentials) {
      throw new AppError("CONFLICT", "远程指挥未启用", 409);
    }
    const trimmed = url.trim();
    if (!/^wss?:\/\/.+/.test(trimmed)) {
      throw new AppError("VALIDATION", "云端地址必须是 ws:// 或 wss:// 开头", 400);
    }
    this.credentials = { ...this.credentials, relayUrl: trimmed };
    await saveRelayCredentials(this.credentials);
    // 中断现有连接/重连计时，退避归零后立即按新地址建连
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.backoffMs = BACKOFF_INITIAL_MS;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* 忽略关闭失败 */
      }
    }
    this.connect();
  }

  /**
   * 生成一次性配对码（桌面设置页入口）：本地生成 → WSS pairing.created 上报云端 → 返回 QR payload。
   * 云端未连接时抛 CONFLICT（设置页提示先启动 relay-server）。
   */
  async createPairingCode(): Promise<{
    code: string;
    expiresAt: string;
    qrPayload: QrPayload;
  }> {
    if (!this.credentials) {
      throw new AppError("CONFLICT", "远程指挥未启用", 409);
    }
    if (this.statusValue !== "online" || !this.ws) {
      throw new AppError(
        "CONFLICT",
        "云端中转未连接，请先启动 relay-server 并等待重连",
        409,
      );
    }
    const code = String(100_000 + Math.floor(Math.random() * 900_000));
    if (!PairingCodeSchema.safeParse(code).success) {
      throw new AppError("INTERNAL", "配对码生成失败", 500);
    }
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
    const qrPayload: QrPayload = {
      relayUrl: this.credentials.relayUrl,
      deviceId: this.credentials.deviceId,
      code,
    };
    const frame: PairingCreatedFrame = makeRelayFrame({
      kind: "pairing.created",
      code,
      expiresAt,
      qrPayload,
    });
    this.ws.send(JSON.stringify(frame));
    return { code, expiresAt, qrPayload };
  }

  // ── 内部 ───────────────────────────────────────────────────────

  private connect(): void {
    if (this.stopped || !this.credentials) return;
    const url = this.credentials.relayUrl;
    this.statusValue = this.backoffMs === BACKOFF_INITIAL_MS ? "connecting" : "reconnecting";
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      console.error("relay 连接创建失败", err);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.on("open", () => {
      this.statusValue = "online";
      this.backoffMs = BACKOFF_INITIAL_MS;
      const hello = makeRelayFrame({
        kind: "desktop.hello",
        deviceId: this.credentials!.deviceId,
        deviceToken: this.credentials!.deviceToken,
        deviceName: this.ctx.config.relayDeviceName,
      });
      ws.send(JSON.stringify(hello));
      this.heartbeatTimer = setInterval(() => {
        if (ws.readyState === ws.OPEN) ws.ping();
      }, HEARTBEAT_MS);
      console.info(`relay 已连接 ${url}（deviceId=${this.credentials!.deviceId}）`);
    });

    ws.on("message", (data) => {
      const frame = parseRelayFrame(data.toString());
      if (frame) this.handleFrame(frame);
    });

    ws.on("close", () => {
      this.clearHeartbeat();
      if (this.ws === ws) this.ws = null;
      if (!this.stopped) {
        console.warn("relay 连接断开，将指数退避重连");
        this.scheduleReconnect();
      }
    });

    ws.on("error", (err) => {
      console.warn("relay 连接错误", err.message);
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.statusValue = "reconnecting";
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, BACKOFF_MAX_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
    this.reconnectTimer.unref();
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private handleFrame(frame: RelayEnvelope): void {
    if (frame.kind === "desktop.ready") {
      if (!frame.ok) {
        console.error(`relay 鉴权失败：${frame.error?.code} ${frame.error?.message ?? ""}`);
        // L1：鉴权失败后停止重连，状态置 disabled（设置页不再显示「云端已连接」）
        this.statusValue = "disabled";
        this.stopped = true;
        this.ws?.close();
        this.ws = null;
        return;
      }
      return;
    }
    if (frame.kind === "rpc") {
      void this.dispatchRpc(frame);
      return;
    }
    if (frame.kind === "pairing.claimed") {
      console.info(`手机「${frame.deviceName}」已完成配对绑定`);
      return;
    }
    // desktop 不消费其它帧
  }

  private async dispatchRpc(frame: RpcFrame): Promise<void> {
    let resultFrame: RpcResultFrame;
    try {
      const result = await this.handlers.handle(frame.method, frame.params);
      resultFrame = makeRelayFrame({
        kind: "rpc.result",
        id: frame.id,
        ok: true,
        result,
      });
    } catch (err) {
      resultFrame = makeRelayFrame({
        kind: "rpc.result",
        id: frame.id,
        ok: false,
        error: this.toRelayError(err),
      });
    }
    if (this.ws && this.ws.readyState === this.ws.OPEN) {
      this.ws.send(JSON.stringify(resultFrame));
    }
  }

  /** AppError/未知错误 → 信封错误码（蛇形大写，message 中文）。 */
  private toRelayError(err: unknown): RelayErrorShape {
    if (err instanceof AppError) {
      const code =
        err.code === "THREAD_BUSY" || err.code === "TOO_MANY_TURNS"
          ? "BUSY"
          : err.code === "ENGINE_UNAVAILABLE"
            ? "INTERNAL"
            : err.code;
      if (
        code === "BUSY" ||
        code === "VALIDATION" ||
        code === "NOT_FOUND" ||
        code === "UNAUTHORIZED" ||
        code === "INTERNAL"
      ) {
        return { code, message: err.message };
      }
      return { code: "INTERNAL", message: err.message };
    }
    if (err instanceof Error) {
      console.error("RPC 处理失败", err);
    }
    return { code: "INTERNAL", message: "电脑端内部错误" };
  }

  /** RuntimeEvent 原样透传（不改写 event），云端再转发给绑定手机。 */
  private forwardRuntime(
    sessionId: string,
    sseId: string,
    event: RuntimeEvent,
  ): void {
    if (!this.credentials || this.ws?.readyState !== this.ws?.OPEN) return;
    const frame: RuntimeForwardFrame = makeRelayFrame({
      kind: "runtime",
      deviceId: this.credentials.deviceId,
      sessionId,
      sseId,
      event,
    });
    try {
      this.ws!.send(JSON.stringify(frame));
    } catch (err) {
      console.warn("runtime 转发失败（连接可能已断开）", err);
    }
  }
}
