/**
 * Electron safeStorage-backed engine secret vault (F-SET-05 / TECH §11.3).
 * Encrypted blobs only — never write plaintext API keys to disk.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Allowlisted secret ids → process env vars injected into Harness. */
export const ENGINE_SECRET_ENV = {
  cursor: "CURSOR_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
} as const;

export type EngineSecretId = keyof typeof ENGINE_SECRET_ENV;

export const ENGINE_SECRET_IDS = Object.keys(
  ENGINE_SECRET_ENV,
) as EngineSecretId[];

export function isEngineSecretId(value: string): value is EngineSecretId {
  return value in ENGINE_SECRET_ENV;
}

export interface SecretCrypto {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export type SecretStatus = Record<EngineSecretId, boolean>;

interface SecretFileV1 {
  version: 1;
  secrets: Partial<Record<EngineSecretId, string>>;
}

export class SecretStore {
  constructor(
    private readonly filePath: string,
    private readonly crypto: SecretCrypto,
  ) {}

  isAvailable(): boolean {
    return this.crypto.isEncryptionAvailable();
  }

  status(): SecretStatus {
    const file = this.readFile();
    const out = {} as SecretStatus;
    for (const id of ENGINE_SECRET_IDS) {
      out[id] = Boolean(file.secrets[id]);
    }
    return out;
  }

  /**
   * Persist an encrypted secret. Refuses when OS encryption is unavailable
   * (no plaintext fallback — callers should use session-only Harness PATCH).
   */
  set(id: EngineSecretId, value: string): void {
    if (!this.isAvailable()) {
      throw new Error(
        "系统密钥加密不可用（safeStorage）。桌面端不会明文落盘；请改用会话内注入或修好 OS 钥匙串后再试。",
      );
    }
    const trimmed = value.trim();
    if (!trimmed) {
      this.clear(id);
      return;
    }
    const file = this.readFile();
    const encrypted = this.crypto.encryptString(trimmed);
    file.secrets[id] = encrypted.toString("base64");
    this.writeFile(file);
  }

  clear(id: EngineSecretId): void {
    const file = this.readFile();
    if (!(id in file.secrets)) return;
    delete file.secrets[id];
    this.writeFile(file);
  }

  /** Decrypt stored secrets into env vars for Harness spawn. */
  loadEnv(): NodeJS.ProcessEnv {
    if (!this.isAvailable()) return {};
    const file = this.readFile();
    const env: NodeJS.ProcessEnv = {};
    for (const id of ENGINE_SECRET_IDS) {
      const b64 = file.secrets[id];
      if (!b64) continue;
      try {
        const plain = this.crypto.decryptString(Buffer.from(b64, "base64"));
        if (plain) env[ENGINE_SECRET_ENV[id]] = plain;
      } catch {
        // Corrupt / wrong machine key — skip; status still shows configured until cleared.
      }
    }
    return env;
  }

  private readFile(): SecretFileV1 {
    try {
      const raw = readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as SecretFileV1;
      if (parsed?.version !== 1 || typeof parsed.secrets !== "object") {
        return { version: 1, secrets: {} };
      }
      return { version: 1, secrets: { ...parsed.secrets } };
    } catch {
      return { version: 1, secrets: {} };
    }
  }

  private writeFile(file: SecretFileV1): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, `${JSON.stringify(file, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }
}
