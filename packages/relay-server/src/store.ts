import { randomBytes } from "node:crypto";
import type { WebSocket } from "ws";

/**
 * 云端内存注册表（TECH §1.3）：只维护
 * 设备 / 手机 / 绑定 / 一次性配对码 / 连接句柄 / 在线状态，
 * 不持久化 transcript 明文；绑定元数据可选落 JSON（原型期仅内存，U2）。
 */

import { isPairingExpired, type PairingRecord } from "./pairing.js";

export interface DeviceRecord {
  deviceId: string;
  deviceToken: string;
  deviceName: string;
  online: boolean;
  lastSeenAt: string;
}

export interface MobileRecord {
  mobileId: string;
  deviceName: string;
  mobileToken: string;
  boundDeviceId: string;
  createdAt: string;
}

/** 携带 HTTP 状态码的业务错误（http/ws 层直接映射为响应体）。 */
export class RelayError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "PAIRING_CODE_EXPIRED"
      | "PAIRING_CODE_USED"
      | "UNAUTHORIZED"
      | "VALIDATION",
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RelayError";
  }
}

type PresenceListener = (
  deviceId: string,
  deviceName: string,
  online: boolean,
) => void;

export class RelayStore {
  private readonly devices = new Map<string, DeviceRecord>();
  private readonly mobiles = new Map<string, MobileRecord>();
  private readonly pairingCodes = new Map<string, PairingRecord>();
  private readonly desktopSockets = new Map<string, WebSocket>();
  private readonly mobileSockets = new Map<string, WebSocket>();
  private readonly presenceListeners: PresenceListener[] = [];

  // ── 设备（desktop） ─────────────────────────────────────────────

  /**
   * desktop.hello 鉴权：设备已注册则校验 token；未注册则自动 provisioning
   * （首帧带来的 token 即为初始凭据，TECH §3.5）。
   */
  authDesktop(deviceId: string, deviceToken: string): boolean {
    const device = this.devices.get(deviceId);
    if (!device) {
      this.devices.set(deviceId, {
        deviceId,
        deviceToken,
        deviceName: "电脑端",
        online: false,
        lastSeenAt: new Date().toISOString(),
      });
      return true;
    }
    return device.deviceToken === deviceToken;
  }

  setDeviceName(deviceId: string, deviceName: string): void {
    const device = this.devices.get(deviceId);
    if (device) device.deviceName = deviceName;
  }

  getDevice(deviceId: string): DeviceRecord | null {
    return this.devices.get(deviceId) ?? null;
  }

  desktopOnline(deviceId: string): boolean {
    return this.desktopSockets.has(deviceId);
  }

  setDesktopSocket(deviceId: string, ws: WebSocket): void {
    const device = this.devices.get(deviceId);
    if (!device) return;
    this.desktopSockets.set(deviceId, ws);
    device.online = true;
    device.lastSeenAt = new Date().toISOString();
    this.emitPresence(deviceId, device.deviceName, true);
  }

  clearDesktopSocket(deviceId: string, ws: WebSocket): void {
    if (this.desktopSockets.get(deviceId) !== ws) return;
    this.desktopSockets.delete(deviceId);
    const device = this.devices.get(deviceId);
    if (device) {
      device.online = false;
      this.emitPresence(deviceId, device.deviceName, false);
    }
  }

  onPresence(fn: PresenceListener): void {
    this.presenceListeners.push(fn);
  }

  private emitPresence(
    deviceId: string,
    deviceName: string,
    online: boolean,
  ): void {
    for (const fn of this.presenceListeners) fn(deviceId, deviceName, online);
  }

  // ── 配对码 ─────────────────────────────────────────────────────

  /** 电脑端经 WSS pairing.created 上报的码（码由电脑端生成，云端只登记与校验）。 */
  acceptPairingCode(record: PairingRecord): void {
    this.pairingCodes.set(record.code, record);
  }

  /** 手机 claim：一次性消费；不存在 404 / 过期 410 / 已用 410（TECH §3.4）。 */
  claimCode(
    code: string,
    deviceName: string,
    now: number = Date.now(),
  ): { mobileId: string; mobileToken: string; deviceId: string; deviceName: string } {
    const record = this.pairingCodes.get(code);
    if (!record) {
      throw new RelayError("NOT_FOUND", "配对码不存在，请在电脑端重新生成", 404);
    }
    if (record.used) {
      throw new RelayError("PAIRING_CODE_USED", "配对码已被使用，请重新生成", 410);
    }
    if (isPairingExpired(record, now)) {
      throw new RelayError("PAIRING_CODE_EXPIRED", "配对码已过期，请重新生成", 410);
    }
    record.used = true;

    const deviceId = record.deviceId;
    const device = this.devices.get(deviceId);
    const mobileId = `mob-${randomBytes(8).toString("hex")}`;
    const mobileToken = randomBytes(32).toString("hex");
    this.mobiles.set(mobileId, {
      mobileId,
      deviceName,
      mobileToken,
      boundDeviceId: deviceId,
      createdAt: new Date().toISOString(),
    });
    return {
      mobileId,
      mobileToken,
      deviceId,
      deviceName: device?.deviceName ?? "电脑端",
    };
  }

  // ── 手机（mobile） ─────────────────────────────────────────────

  mobileByToken(mobileToken: string): MobileRecord | null {
    for (const mobile of this.mobiles.values()) {
      if (mobile.mobileToken === mobileToken) return mobile;
    }
    return null;
  }

  getMobile(mobileId: string): MobileRecord | null {
    return this.mobiles.get(mobileId) ?? null;
  }

  /** 解绑：删除绑定与手机记录，token 立即失效（U3）。 */
  unbindMobile(mobileId: string): boolean {
    this.mobileSockets.get(mobileId)?.close(4000, "unbound");
    this.mobileSockets.delete(mobileId);
    return this.mobiles.delete(mobileId);
  }

  boundDeviceOf(mobileId: string): DeviceRecord | null {
    const mobile = this.mobiles.get(mobileId);
    if (!mobile) return null;
    return this.devices.get(mobile.boundDeviceId) ?? null;
  }

  boundMobileIds(deviceId: string): string[] {
    const out: string[] = [];
    for (const mobile of this.mobiles.values()) {
      if (mobile.boundDeviceId === deviceId) out.push(mobile.mobileId);
    }
    return out;
  }

  setMobileSocket(mobileId: string, ws: WebSocket): void {
    this.mobileSockets.set(mobileId, ws);
  }

  removeMobileSocket(mobileId: string, ws: WebSocket): void {
    if (this.mobileSockets.get(mobileId) === ws) this.mobileSockets.delete(mobileId);
  }

  // ── 路由 ───────────────────────────────────────────────────────

  /** 发往某设备的 desktop 连接；不在线返回 false（由 ws 层回 DEVICE_OFFLINE）。 */
  routeToDesktop(deviceId: string, frame: unknown): boolean {
    const ws = this.desktopSockets.get(deviceId);
    if (!ws || ws.readyState !== ws.OPEN) return false;
    ws.send(JSON.stringify(frame));
    return true;
  }

  /** 转发给绑定该设备的所有在线手机（rpc.result / runtime 广播，手机按帧内 id 过滤）。 */
  routeToDeviceMobiles(deviceId: string, frame: unknown): void {
    const payload = JSON.stringify(frame);
    for (const mobileId of this.boundMobileIds(deviceId)) {
      const ws = this.mobileSockets.get(mobileId);
      if (ws && ws.readyState === ws.OPEN) ws.send(payload);
    }
  }

  routeToMobile(mobileId: string, frame: unknown): void {
    const ws = this.mobileSockets.get(mobileId);
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
  }

  // ── 运维 ───────────────────────────────────────────────────────

  stats(): { devices: number; online: number; mobiles: number } {
    return {
      devices: this.devices.size,
      online: this.desktopSockets.size,
      mobiles: this.mobiles.size,
    };
  }

  closeAll(): void {
    for (const ws of this.desktopSockets.values()) ws.close();
    for (const ws of this.mobileSockets.values()) ws.close();
    this.desktopSockets.clear();
    this.mobileSockets.clear();
    this.presenceListeners.length = 0;
  }
}
