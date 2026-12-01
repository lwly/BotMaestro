import { gcm } from "@noble/ciphers/aes.js";
import { z } from "zod";

/**
 * 电脑与手机之间的对话信封。密钥只出现在本机二维码里，relay 看不到。
 * AES-GCM 用纯 JS 实现：uni-app 原生引擎和局域网 http 页面没有 crypto.subtle。
 * 盒外的 method / id / deviceId 放进 AAD，盒内带时间戳，避免中转改字段或重放。
 */
export const SealedBoxSchema = z.object({
  v: z.literal(1),
  enc: z.literal(true),
  alg: z.literal("aes-256-gcm"),
  iv: z.string().min(1),
  tag: z.string().min(1),
  ciphertext: z.string().min(1),
});
export type SealedBox = z.infer<typeof SealedBoxSchema>;

/** 超过这个窗口的密封帧一律拒绝。重启后靠它挡住已丢失的 id 记录。 */
export const SEAL_MAX_AGE_MS = 5 * 60 * 1000;

export function isSealedBox(value: unknown): value is SealedBox {
  return SealedBoxSchema.safeParse(value).success;
}

/** 长度前缀，避免字段里的分隔符把 AAD 拼错。 */
export function bindAad(parts: readonly string[]): string {
  return parts.map((part) => `${part.length}:${part}`).join("\n");
}

export function rpcParamsAad(method: string, id: string, deviceId: string): string {
  return bindAad(["rpc", method, id, deviceId]);
}

export function rpcResultAad(id: string, deviceId: string): string {
  return bindAad(["result", id, deviceId]);
}

export function runtimeAad(deviceId: string, sessionId: string, sseId: string): string {
  return bindAad(["runtime", deviceId, sessionId, sseId]);
}

/** 已经处理过的 RPC id。窗口和密封帧时间戳一致。 */
export class SeenIds {
  private readonly seen = new Map<string, number>();

  constructor(private readonly ttlMs = SEAL_MAX_AGE_MS) {}

  /** 第一次见到返回 true。重复 id 返回 false。 */
  claim(id: string, now = Date.now()): boolean {
    for (const [key, exp] of this.seen) {
      if (exp <= now) this.seen.delete(key);
    }
    if (this.seen.has(id)) return false;
    this.seen.set(id, now + this.ttlMs);
    return true;
  }
}

export function isContentKey(value: string): boolean {
  try {
    return b64ToBytes(value).length === 32;
  } catch {
    return false;
  }
}

function bytesToB64(bytes: Uint8Array): string {
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw);
}

function b64ToBytes(value: string): Uint8Array {
  const raw = atob(value);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function randomIv(): Uint8Array {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error("当前环境没有安全随机数，无法加密");
  }
  const iv = new Uint8Array(12);
  cryptoObj.getRandomValues(iv);
  return iv;
}

function keyBytes(keyB64: string): Uint8Array {
  const raw = b64ToBytes(keyB64);
  if (raw.length !== 32) throw new Error("内容密钥长度不正确");
  return raw;
}

export async function sealJson(keyB64: string, value: unknown, aad: string): Promise<SealedBox> {
  const iv = randomIv();
  const plain = new TextEncoder().encode(JSON.stringify({ t: Date.now(), v: value }));
  const sealed = gcm(keyBytes(keyB64), iv, new TextEncoder().encode(aad)).encrypt(plain);
  const ciphertext = sealed.slice(0, sealed.length - 16);
  const tag = sealed.slice(sealed.length - 16);
  return {
    v: 1,
    enc: true,
    alg: "aes-256-gcm",
    iv: bytesToB64(iv),
    tag: bytesToB64(tag),
    ciphertext: bytesToB64(ciphertext),
  };
}

export async function openJson(
  keyB64: string,
  box: SealedBox,
  aad: string,
  now = Date.now(),
): Promise<unknown> {
  const iv = b64ToBytes(box.iv);
  const tag = b64ToBytes(box.tag);
  const ciphertext = b64ToBytes(box.ciphertext);
  const joined = new Uint8Array(ciphertext.length + tag.length);
  joined.set(ciphertext, 0);
  joined.set(tag, ciphertext.length);
  const plain = gcm(keyBytes(keyB64), iv, new TextEncoder().encode(aad)).decrypt(joined);
  const payload = JSON.parse(new TextDecoder().decode(plain)) as { t?: unknown; v?: unknown };
  if (typeof payload?.t !== "number" || !Number.isFinite(payload.t)) {
    throw new Error("密封帧缺少时间戳");
  }
  if (Math.abs(now - payload.t) > SEAL_MAX_AGE_MS) {
    throw new Error("密封帧已过期");
  }
  return payload.v;
}
