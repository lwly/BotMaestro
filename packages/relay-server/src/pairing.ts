/**
 * 一次性配对码：6 位数字、5 分钟过期、只能消费一次（TECH §3.5）。
 */

export const PAIRING_TTL_MS = 5 * 60 * 1000;

export interface PairingRecord {
  code: string;
  deviceId: string;
  /** epoch ms；过期后 claim 拒绝。 */
  expiresAt: number;
  used: boolean;
}

/** 生成 6 位数字配对码（100000-999999，避开前导零在扫码/手输时的歧义）。 */
export function newPairingCode(): string {
  return String(100_000 + Math.floor(Math.random() * 900_000));
}

export function isPairingExpired(record: PairingRecord, now: number): boolean {
  return now >= record.expiresAt;
}

export function newPairingRecord(deviceId: string, expiresAt: number): PairingRecord {
  return { code: newPairingCode(), deviceId, expiresAt, used: false };
}
