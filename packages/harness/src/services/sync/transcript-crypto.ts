/**
 * Optional client-side transcript encryption (OQ-11 / F-SYNC-07).
 * Key stays on the device (or shared via BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY for dual-device mock).
 */
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const TRANSCRIPT_ENC_ALG = "aes-256-gcm" as const;

export interface EncryptedTranscriptPayload {
  v: 1;
  enc: true;
  alg: typeof TRANSCRIPT_ENC_ALG;
  iv: string;
  tag: string;
  ciphertext: string;
}

export function isEncryptedTranscriptPayload(
  data: unknown,
): data is EncryptedTranscriptPayload {
  if (!data || typeof data !== "object") return false;
  const o = data as Record<string, unknown>;
  return (
    o.enc === true &&
    o.v === 1 &&
    o.alg === TRANSCRIPT_ENC_ALG &&
    typeof o.iv === "string" &&
    typeof o.tag === "string" &&
    typeof o.ciphertext === "string"
  );
}

export async function loadOrCreateClientEncryptKey(
  dataDir: string,
): Promise<Buffer> {
  const env = process.env.BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY?.trim();
  if (env) {
    const fromEnv = Buffer.from(env, "base64");
    if (fromEnv.length === 32) return fromEnv;
    const hex = Buffer.from(env, "hex");
    if (hex.length === 32) return hex;
  }

  const path = join(dataDir, "sync", "client-encrypt.key");
  try {
    const existing = await readFile(path);
    if (existing.length === 32) return existing;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw err;
  }

  const key = randomBytes(32);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, key, { mode: 0o600 });
  return key;
}

export function encryptTranscriptLines(
  lines: unknown[],
  key: Buffer,
): EncryptedTranscriptPayload {
  const iv = randomBytes(12);
  const cipher = createCipheriv(TRANSCRIPT_ENC_ALG, key, iv);
  const plain = Buffer.from(JSON.stringify({ lines }), "utf8");
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    enc: true,
    alg: TRANSCRIPT_ENC_ALG,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: enc.toString("base64"),
  };
}

export function decryptTranscriptLines(
  payload: EncryptedTranscriptPayload,
  key: Buffer,
): unknown[] {
  const iv = Buffer.from(payload.iv, "base64");
  const tag = Buffer.from(payload.tag, "base64");
  const data = Buffer.from(payload.ciphertext, "base64");
  const decipher = createDecipheriv(TRANSCRIPT_ENC_ALG, key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  const parsed = JSON.parse(plain.toString("utf8")) as { lines?: unknown[] };
  return Array.isArray(parsed.lines) ? parsed.lines : [];
}
