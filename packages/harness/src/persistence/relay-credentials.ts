import { mkdir, readFile, rename, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * 电脑端 Relay 凭据持久化（TECH §3.5）：
 * `~/.botmaestro/relay/credentials.json`（deviceId + deviceToken），文件权限 0600。
 * deviceToken 为 32 字节 hex；云端 provisioning 后长期复用。
 */

export interface RelayCredentials {
  deviceId: string;
  deviceToken: string;
  relayUrl: string;
}

/** 待消费配对码（桌面端生成后即使重启也能提示，可选持久化）。 */
export interface PendingPairing {
  code: string;
  expiresAt: string;
  qrPayload: {
    relayUrl: string;
    deviceId: string;
    code: string;
  };
}

export function relayCredentialsDir(): string {
  return join(homedir(), ".botmaestro", "relay");
}

export function relayCredentialsPath(): string {
  return join(relayCredentialsDir(), "credentials.json");
}

export async function loadRelayCredentials(): Promise<RelayCredentials | null> {
  try {
    const raw = await readFile(relayCredentialsPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<RelayCredentials>;
    if (
      typeof parsed.deviceId === "string" &&
      typeof parsed.deviceToken === "string" &&
      typeof parsed.relayUrl === "string" &&
      parsed.deviceToken.length === 64
    ) {
      return {
        deviceId: parsed.deviceId,
        deviceToken: parsed.deviceToken,
        relayUrl: parsed.relayUrl,
      };
    }
    return null;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw err;
  }
}

/** 写入凭据（优先原子写 + 0600；rename 受限环境回退直写）。 */
export async function saveRelayCredentials(
  credentials: RelayCredentials,
): Promise<void> {
  const dir = relayCredentialsDir();
  await mkdir(dir, { recursive: true });
  const path = relayCredentialsPath();
  const body = `${JSON.stringify(credentials, null, 2)}\n`;
  const tmp = `${path}.tmp`;
  try {
    await writeFile(tmp, body, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, path);
  } catch {
    // 某些受限环境拦截 rename，直接写目标文件
    await writeFile(path, body, { encoding: "utf8", mode: 0o600 });
  }
  await chmod(path, 0o600);
}

export async function clearRelayCredentials(): Promise<void> {
  try {
    await writeFile(relayCredentialsPath(), "");
  } catch {
    /* 目录尚无凭据文件时忽略 */
  }
}

/** 生成新设备凭据（deviceId 短随机，deviceToken 32 字节 hex）。 */
export function newRelayCredentials(relayUrl: string): RelayCredentials {
  return {
    deviceId: `dev-${randomBytes(8).toString("hex")}`,
    deviceToken: randomBytes(32).toString("hex"),
    relayUrl,
  };
}

const pendingPath = () => join(relayCredentialsDir(), "pending-pairing.json");

export async function savePendingPairing(pending: PendingPairing): Promise<void> {
  const dir = relayCredentialsDir();
  await mkdir(dir, { recursive: true });
  await writeFile(pendingPath(), `${JSON.stringify(pending, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

export async function loadPendingPairing(): Promise<PendingPairing | null> {
  try {
    const raw = await readFile(pendingPath(), "utf8");
    return JSON.parse(raw) as PendingPairing;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    return null;
  }
}
