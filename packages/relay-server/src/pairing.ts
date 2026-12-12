/**
 * 一次性配对码：6 位数字、5 分钟过期、只能消费一次（TECH §3.5）。
 */
import { randomInt } from "node:crypto";

export const PAIRING_TTL_MS = 5 * 60 * 1000;

export interface PairingRecord {
  code: string;
  deviceId: string;
  /** epoch ms；过期后 claim 拒绝。 */
  expiresAt: number;
  used: boolean;
  usedAt?: number;
}

/** 生成 6 位数字配对码（000000-999999，CSPRNG）。 */
export function newPairingCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function isPairingExpired(record: PairingRecord, now: number): boolean {
  return now >= record.expiresAt;
}

export function newPairingRecord(deviceId: string, expiresAt: number): PairingRecord {
  return { code: newPairingCode(), deviceId, expiresAt, used: false };
}
