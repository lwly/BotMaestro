import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { renameSync, writeFileSync } from "node:fs";
import type { WebSocket } from "ws";

/**
 * 云端内存注册表（TECH §1.3）：只维护
 * 设备 / 手机 / 绑定 / 一次性配对码 / 连接句柄 / 在线状态，
 * 不持久化 transcript 明文；设备与手机绑定元数据落 JSON，配对码仍仅内存。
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

const CLAIM_WINDOW_MS = 5 * 60 * 1000;
const CLAIM_PER_IP = 20;
const CLAIM_IP_MAX_KEYS = 1024;
const USED_PAIRING_RETENTION_MS = 60_000;

export class RelayStore {
  private readonly devices = new Map<string, DeviceRecord>();
  private readonly mobiles = new Map<string, MobileRecord>();
  private readonly pairingCodes = new Map<string, PairingRecord>();
  private readonly desktopSockets = new Map<string, WebSocket>();
  private readonly mobileSockets = new Map<string, WebSocket>();
  private readonly presenceListeners: PresenceListener[] = [];
  private readonly claimsByIp = new Map<string, number[]>();
  private persistPath: string | null = null;

  /** 从磁盘恢复已登记设备。文件不存在时返回空表。 */
  static async open(persistPath: string): Promise<RelayStore> {
    const store = new RelayStore();
    store.persistPath = persistPath;
    try {
      const raw = await readFile(persistPath, "utf8");
      const parsed = JSON.parse(raw) as { devices?: DeviceRecord[]; mobiles?: MobileRecord[] };
      for (const device of parsed.devices ?? []) {
        if (device?.deviceId && device.deviceToken) store.devices.set(device.deviceId, device);
      }
      for (const mobile of parsed.mobiles ?? []) {
        if (mobile?.mobileId && mobile.mobileToken) store.mobiles.set(mobile.mobileId, mobile);
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
    }
    return store;
  }

  private persist(): void {
    if (!this.persistPath) return;
    const body = `${JSON.stringify({
      devices: [...this.devices.values()],
      mobiles: [...this.mobiles.values()],
    }, null, 2)}\n`;
    const tmp = `${this.persistPath}.tmp`;
    writeFileSync(tmp, body, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, this.persistPath);
  }

  // ── 设备（desktop） ─────────────────────────────────────────────

  /**
   * 预先登记。已存在且令牌一致则幂等成功；令牌不同拒绝，避免重启后被抢注。
   */
  enroll(deviceId: string, deviceToken: string, deviceName = "电脑端"): boolean {
    const existing = this.devices.get(deviceId);
    if (existing) return existing.deviceToken === deviceToken;
    this.devices.set(deviceId, {
      deviceId,
      deviceToken,
      deviceName,
      online: false,
      lastSeenAt: new Date().toISOString(),
    });
    this.persist();
    return true;
  }

  /** desktop.hello：只接受已经登记且令牌一致的设备。 */
  authDesktop(deviceId: string, deviceToken: string): boolean {
    const device = this.devices.get(deviceId);
    if (!device || device.deviceToken.length !== deviceToken.length) return false;
    return timingSafeEqual(Buffer.from(device.deviceToken), Buffer.from(deviceToken));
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

  /**
   * 电脑端经 WSS pairing.created 上报的码。
   * 同一设备的旧码作废；别人还没过期的码不能被覆盖。
   */
  acceptPairingCode(record: PairingRecord): boolean {
    this.prunePairingCodes(Date.now());
    const stale: string[] = [];
    for (const [code, existing] of this.pairingCodes) {
      if (existing.deviceId === record.deviceId && code !== record.code) stale.push(code);
    }
    for (const code of stale) this.pairingCodes.delete(code);
    const taken = this.pairingCodes.get(record.code);
    if (
      taken &&
      taken.deviceId !== record.deviceId &&
      !taken.used &&
      !isPairingExpired(taken, Date.now())
    ) {
      return false;
    }
    this.pairingCodes.set(record.code, record);
    return true;
  }

  /**
   * 配对 claim 限流：每个来源 5 分钟 20 次。
   * 不再设全局限额：一个客户端就能把共享配额打满，别人都配不上。
   * ponytail: 按来源计数，分布式扫 6 位码要很多地址；要再收紧就改成按配对码失败次数。
   */
  allowClaim(ip: string, now = Date.now()): boolean {
    this.pruneClaims(now);
    const hits = (this.claimsByIp.get(ip) ?? []).filter((t) => now - t < CLAIM_WINDOW_MS);
    if (hits.length >= CLAIM_PER_IP) {
      this.claimsByIp.set(ip, hits);
      return false;
    }
    hits.push(now);
    this.claimsByIp.set(ip, hits);
    while (this.claimsByIp.size > CLAIM_IP_MAX_KEYS) {
      const oldest = this.claimsByIp.keys().next().value;
      if (oldest === undefined) break;
      this.claimsByIp.delete(oldest);
    }
    return true;
  }

  private pruneClaims(now: number): void {
    for (const [ip, timestamps] of this.claimsByIp) {
      const live = timestamps.filter((t) => now - t < CLAIM_WINDOW_MS);
      if (live.length === 0) this.claimsByIp.delete(ip);
      else if (live.length !== timestamps.length) this.claimsByIp.set(ip, live);
    }
  }

  private prunePairingCodes(now: number, exceptCode?: string): void {
    for (const [code, record] of this.pairingCodes) {
      const usedStale =
        record.used &&
        (record.usedAt === undefined || now - record.usedAt >= USED_PAIRING_RETENTION_MS);
      if (code !== exceptCode && (isPairingExpired(record, now) || usedStale)) {
        this.pairingCodes.delete(code);
      }
    }
  }

  /** 手机 claim：一次性消费；不存在 404 / 过期 410 / 已用 410（TECH §3.4）。 */
  claimCode(
    code: string,
    deviceName: string,
    now: number = Date.now(),
  ): { mobileId: string; mobileToken: string; deviceId: string; deviceName: string } {
    this.prunePairingCodes(now, code);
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
    record.usedAt = now;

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
    this.persist();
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
    const removed = this.mobiles.delete(mobileId);
    if (removed) this.persist();
    return removed;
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
