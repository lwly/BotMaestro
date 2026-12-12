import { randomBytes, randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveDataDir } from "@botmaestro/protocol";
import {
  PairingCodeSchema,
  SeenIds,
  isSealedBox,
  makeRelayFrame,
  mobileMethodAllowed,
  openJson,
  parseRelayFrame,
  rpcParamsAad,
  rpcResultAad,
  runtimeAad,
  sealJson,
  type PairingCreatedFrame,
  type QrPayload,
  type RelayEnvelope,
  type RelayError as RelayErrorShape,
  type RpcFrame,
  type RpcResultFrame,
  type RuntimeEvent,
  type RuntimeForwardFrame,
  type SealedBox,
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
import {
  loadMobileDevices,
  mobilePermFor,
  removeMobileDevice,
  upsertMobileDevice,
} from "../../persistence/mobile-devices.js";
import { EventForwarder } from "./event-forwarder.js";
import { isRelayUrlAllowed } from "./relay-url.js";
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
/** 旧版共用密钥 operate 宽限截止：此后降为 view（手机端重新配对即迁回 per-phone 密钥）。 */
const LEGACY_SHARED_KEY_OPERATE_UNTIL = Date.UTC(2027, 2, 1); // 2027-03-01
let legacyWarnedAt = 0;

function legacySharedKeyPerm(): "operate" | "view" {
  if (Date.now() < LEGACY_SHARED_KEY_OPERATE_UNTIL) {
    if (Date.now() - legacyWarnedAt > 24 * 3600 * 1000) {
      legacyWarnedAt = Date.now();
      console.warn(
        "检测到旧版共用配对密钥（v0.6），宽限期后（2027-03-01）将降为 view 权限；" +
          "请在手机端解绑后重新配对以迁移到 per-phone 密钥",
      );
    }
    return "operate";
  }
  return "view";
}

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
  private readonly seenRpc = new SeenIds();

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
    this.credentials = {
      ...this.credentials,
      relayUrl: effectiveUrl,
    };
    await saveRelayCredentials(this.credentials);

    this.forwarder = new EventForwarder(this.ctx.hub, (outbound) => {
      // 全局事件（如 engine.unavailable 无 threadId）暂不下发手机
      if (!outbound.threadId) return;
      this.forwardRuntime(outbound.threadId, outbound.sseId, outbound);
    });
    this.forwarder.start();

    this.connect();
  }

  /** 配对按钮按需启动后短暂等待首轮连接，避免用户必须连点两次。 */
  async waitForOnline(timeoutMs = 3_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.statusValue === "online") return true;
      if (this.stopped && this.statusValue === "disabled") return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return this.statusValue === "online";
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
    if (!isRelayUrlAllowed(trimmed)) {
      throw new AppError("VALIDATION", "非本机中转必须使用 wss://", 400);
    }
    this.credentials = { ...this.credentials, relayUrl: trimmed };
    await saveRelayCredentials(this.credentials);
    // 中断现有连接/重连计时，退避归零后立即按新地址建连
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.backoffMs = BACKOFF_INITIAL_MS;
    this.stopped = false;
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
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    if (!PairingCodeSchema.safeParse(code).success) {
      throw new AppError("INTERNAL", "配对码生成失败", 500);
    }
    const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
    const contentKey = randomBytes(32).toString("base64");
    this.credentials = {
      ...this.credentials,
      pendingKey: { code, contentKey, expiresAt },
    };
    await saveRelayCredentials(this.credentials);
    const qrPayload: QrPayload = {
      relayUrl: this.credentials.relayUrl,
      deviceId: this.credentials.deviceId,
      code,
      contentKey,
    };
    // 上报云端的帧不带 contentKey，中转看不到对话密钥。
    const frame: PairingCreatedFrame = makeRelayFrame({
      kind: "pairing.created",
      code,
      expiresAt,
      qrPayload: {
        relayUrl: qrPayload.relayUrl,
        deviceId: qrPayload.deviceId,
        code,
      },
    });
    this.ws.send(JSON.stringify(frame));
    return { code, expiresAt, qrPayload };
  }

  // ── 内部 ───────────────────────────────────────────────────────

  private connect(): void {
    void this.connectAsync();
  }

  private async connectAsync(): Promise<void> {
    if (this.stopped || !this.credentials) return;
    const url = this.credentials.relayUrl;
    if (!isRelayUrlAllowed(url)) {
      console.error(`拒绝连接非加密的远程中转：${url}`);
      this.stopped = true;
      this.statusValue = "disabled";
      return;
    }
    const enrolled = await this.enroll();
    if (this.stopped || !this.credentials) return;
    if (!enrolled) {
      this.scheduleReconnect();
      return;
    }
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
    let connHeartbeat: NodeJS.Timeout | null = null;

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
      let pongPending = false;
      ws.on("pong", () => {
        pongPending = false;
      });
      connHeartbeat = setInterval(() => {
        if (ws.readyState !== ws.OPEN) return;
        if (pongPending) {
          ws.terminate();
          return;
        }
        pongPending = true;
        ws.ping();
      }, HEARTBEAT_MS);
      this.heartbeatTimer = connHeartbeat;
      console.info(`relay 已连接 ${url}（deviceId=${this.credentials!.deviceId}）`);
    });

    ws.on("message", (data) => {
      const frame = parseRelayFrame(data.toString());
      if (frame) this.handleFrame(frame);
    });

    ws.on("close", () => {
      if (connHeartbeat) clearInterval(connHeartbeat);
      if (this.heartbeatTimer === connHeartbeat) this.heartbeatTimer = null;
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
      void this.rememberPhone(frame.mobileId, frame.deviceName);
      console.info(`手机「${frame.deviceName}」已完成配对绑定`);
      return;
    }
    if (frame.kind === "mobile.unbound") {
      void this.forgetMobile(frame.mobileId);
      return;
    }
    // desktop 不消费其它帧
  }

  private async dispatchRpc(frame: RpcFrame): Promise<void> {
    let resultFrame: RpcResultFrame;
    try {
      const opened = await this.openParams(frame);
      // ── 手机访问控制统一校验点（TECH v0.7 §5，M2-B）────────────────
      // sealed-box 打开后按密钥定位设备：per-phone 密钥查设备表（无记录默认 view，
      // 新增端点默认不在白名单）；旧版共用密钥（无 mobileId）保持 v0.6 行为放行。
      const mobileId = this.mobileIdForKey(opened.key);
      // 旧版共用密钥（v0.6，无 mobileId 无从分级）：迁移宽限期内维持 operate，
      // 过期后降为 view——宽限期内每 24h 提醒一次重新配对换 per-phone 密钥。
      const perm = mobileId
        ? mobilePermFor(await loadMobileDevices(), mobileId)
        : legacySharedKeyPerm();
      if (!mobileMethodAllowed(frame.method, perm)) {
        throw new AppError("MOBILE_DENIED", "当前设备权限档位不允许该操作", 403);
      }
      if (!this.seenRpc.claim(frame.id)) {
        throw new AppError("UNAUTHORIZED", "拒绝重放的指令", 401);
      }
      const result = await this.handlers.handle(frame.method, opened.value);
      if (frame.method === "unbind") this.forgetKey(opened.key);
      const wire = await sealJson(
        opened.key,
        result,
        rpcResultAad(frame.id, this.credentials?.deviceId ?? ""),
      );
      resultFrame = makeRelayFrame({
        kind: "rpc.result",
        id: frame.id,
        ok: true,
        result: wire,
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
        code === "MOBILE_DENIED" ||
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

  /** 对话事件按每部手机的密钥各封一份再转发。没有密钥时不发明文。 */
  private forwardRuntime(
    sessionId: string,
    sseId: string,
    event: RuntimeEvent,
  ): void {
    void this.sendRuntime(sessionId, sseId, event).catch((err) => {
      console.warn("runtime 转发失败（连接可能已断开）", err);
    });
  }

  private async sendRuntime(
    sessionId: string,
    sseId: string,
    event: RuntimeEvent,
  ): Promise<void> {
    const creds = this.credentials;
    const ws = this.ws;
    if (!creds || !ws || ws.readyState !== ws.OPEN) return;
    const keys = this.sealKeys();
    if (!keys.length) return;
    for (const key of keys) {
      const frame: RuntimeForwardFrame = makeRelayFrame({
        kind: "runtime",
        deviceId: creds.deviceId,
        sessionId,
        sseId,
        event: await sealJson(key, event, runtimeAad(creds.deviceId, sessionId, sseId)),
      });
      ws.send(JSON.stringify(frame));
    }
  }

  /** 已配对的手机各一把。还没有按手机拆开时，沿用文件里的旧共用密钥。 */
  private sealKeys(): string[] {
    const creds = this.credentials;
    if (!creds) return [];
    const phones = Object.values(creds.phoneKeys ?? {}).filter((key) => key.length > 0);
    if (phones.length) return [...new Set(phones)];
    return creds.contentKey ? [creds.contentKey] : [];
  }

  private async openParams(frame: RpcFrame): Promise<{ value: unknown; key: string }> {
    const keys = this.sealKeys();
    if (!isSealedBox(frame.params)) {
      throw new AppError("UNAUTHORIZED", "拒绝未加密的远程指令", 401);
    }
    return this.openBox(
      frame.params,
      rpcParamsAad(frame.method, frame.id, this.credentials?.deviceId ?? ""),
      keys,
    );
  }

  private async openBox(
    box: SealedBox,
    aad: string,
    keys: string[],
  ): Promise<{ value: unknown; key: string }> {
    if (!keys.length) throw new AppError("UNAUTHORIZED", "缺少内容密钥", 401);
    let last: unknown;
    for (const key of keys) {
      try {
        return { value: await openJson(key, box, aad), key };
      } catch (err) {
        last = err;
      }
    }
    if (last instanceof AppError) throw last;
    throw new AppError("UNAUTHORIZED", "无法解密远程指令", 401);
  }

  private async rememberPhone(mobileId: string, deviceName?: string): Promise<void> {
    const creds = this.credentials;
    const pending = creds?.pendingKey;
    if (!creds || !pending) return;
    if (Date.parse(pending.expiresAt) < Date.now()) return;
    const phoneKeys = { ...(creds.phoneKeys ?? {}), [mobileId]: pending.contentKey };
    this.credentials = {
      deviceId: creds.deviceId,
      deviceToken: creds.deviceToken,
      relayUrl: creds.relayUrl,
      phoneKeys,
    };
    await saveRelayCredentials(this.credentials);
    // 设备表落库：默认 view 档（TECH §5），升级 operate 由电脑端设备页确认
    await upsertMobileDevice({
      deviceId: mobileId,
      label: deviceName?.trim() || "手机",
      perm: "view",
      pairedAt: new Date().toISOString(),
    });
  }

  /** 按内容密钥反查 mobileId；旧版共用密钥返回 null。 */
  private mobileIdForKey(key: string): string | null {
    const creds = this.credentials;
    if (!creds) return null;
    for (const [id, value] of Object.entries(creds.phoneKeys ?? {})) {
      if (value === key) return id;
    }
    return null;
  }

  private forgetKey(key: string): void {
    const creds = this.credentials;
    if (!creds || !key) return;
    const phoneKeys = { ...(creds.phoneKeys ?? {}) };
    for (const [id, value] of Object.entries(phoneKeys)) {
      if (value === key) delete phoneKeys[id];
    }
    const contentKey = creds.contentKey === key ? undefined : creds.contentKey;
    this.credentials = this.withoutKeys(creds, phoneKeys, contentKey);
    void saveRelayCredentials(this.credentials);
  }

  /** 电脑端主动解绑一部手机：删设备表记录与本地内容密钥（云端侧残余配对由手机下次使用失败自然失效）。 */
  async unbindMobile(mobileId: string): Promise<void> {
    this.forgetMobile(mobileId);
  }

  private forgetMobile(mobileId: string): void {
    const creds = this.credentials;
    if (!creds) return;
    void removeMobileDevice(mobileId);
    const phoneKeys = { ...(creds.phoneKeys ?? {}) };
    if (Object.prototype.hasOwnProperty.call(phoneKeys, mobileId)) {
      delete phoneKeys[mobileId];
      this.credentials = this.withoutKeys(creds, phoneKeys, creds.contentKey);
      void saveRelayCredentials(this.credentials);
      return;
    }
    if (Object.keys(phoneKeys).length === 0 && creds.contentKey) {
      this.credentials = this.withoutKeys(creds, phoneKeys, undefined);
      void saveRelayCredentials(this.credentials);
    }
  }

  private withoutKeys(
    creds: NonNullable<RelayClient["credentials"]>,
    phoneKeys: Record<string, string>,
    contentKey: string | undefined,
  ): NonNullable<RelayClient["credentials"]> {
    return {
      deviceId: creds.deviceId,
      deviceToken: creds.deviceToken,
      relayUrl: creds.relayUrl,
      ...(contentKey ? { contentKey } : {}),
      ...(Object.keys(phoneKeys).length ? { phoneKeys } : {}),
      ...(creds.pendingKey ? { pendingKey: creds.pendingKey } : {}),
    };
  }

  private async enroll(): Promise<boolean> {
    const cred = this.credentials;
    if (!cred) return false;
    const token = await readEnrollToken(cred.relayUrl);
    if (!token) {
      if (isLoopbackRelayUrl(cred.relayUrl)) {
        console.warn("本机中转还没有登记令牌，稍后重试");
        return false;
      }
      console.error("远程中转需要环境变量 BOTMAESTRO_RELAY_ENROLL_TOKEN");
      this.stopped = true;
      this.statusValue = "disabled";
      return false;
    }
    try {
      const res = await fetch(`${httpOrigin(cred.relayUrl)}/devices/enroll`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          enrollToken: token,
          deviceId: cred.deviceId,
          deviceToken: cred.deviceToken,
          deviceName: this.ctx.config.relayDeviceName,
        }),
      });
      if (res.ok) return true;
      if (res.status === 401 || res.status === 403) {
        console.error("设备登记被拒绝");
        this.stopped = true;
        this.statusValue = "disabled";
        return false;
      }
      console.warn(`设备登记失败 HTTP ${res.status}，稍后重试`);
      return false;
    } catch (err) {
      console.warn("设备登记失败，稍后重试", err);
      return false;
    }
  }
}

function isLoopbackRelayUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function httpOrigin(wsUrl: string): string {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "";
  url.search = "";
  url.hash = "";
  return url.origin;
}

async function readEnrollToken(relayUrl: string): Promise<string> {
  const fromEnv = process.env.BOTMAESTRO_RELAY_ENROLL_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  let loopback: boolean;
  try {
    const url = new URL(relayUrl);
    loopback =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "::1";
  } catch {
    return "";
  }
  if (!loopback) return "";
  try {
    return (
      await readFile(join(resolveDataDir(), "relay-server", "enroll-token"), "utf8")
    ).trim();
  } catch {
    return "";
  }
}
