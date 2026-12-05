import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveDataDir } from "@botmaestro/protocol";
import {
  MobileDeviceSchema,
  type MobileDevice,
  type MobilePerm,
} from "@botmaestro/protocol";

/**
 * 手机设备表持久化（TECH v0.7 §5）：
 * `~/.botmaestro/mobile/devices.json`——deviceId、label、perm("view"|"operate")、pairedAt。
 * 配对时默认 view，升级 operate 需电脑端确认（设备页 PATCH）。
 * 不存任何凭据；内容密钥仍在 relay credentials（0600）里。
 */

/** baseDir 仅供测试注入；缺省从数据目录派生（生产即 ~/.botmaestro/mobile）。 */
export function mobileDevicesDir(baseDir?: string): string {
  return baseDir ?? join(resolveDataDir(), "mobile");
}

function mobileDevicesPath(baseDir?: string): string {
  return join(mobileDevicesDir(baseDir), "devices.json");
}

export async function loadMobileDevices(baseDir?: string): Promise<MobileDevice[]> {
  try {
    const raw = await readFile(mobileDevicesPath(baseDir), "utf8");
    const parsed = JSON.parse(raw) as { devices?: unknown };
    if (!Array.isArray(parsed.devices)) return [];
    const out: MobileDevice[] = [];
    for (const item of parsed.devices) {
      const record = MobileDeviceSchema.safeParse(item);
      if (record.success) out.push(record.data);
    }
    return out;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return [];
    return [];
  }
}

export async function saveMobileDevices(devices: MobileDevice[], baseDir?: string): Promise<void> {
  const dir = mobileDevicesDir(baseDir);
  await mkdir(dir, { recursive: true });
  const path = mobileDevicesPath(baseDir);
  const body = `${JSON.stringify({ devices }, null, 2)}\n`;
  const tmp = `${path}.tmp`;
  try {
    await writeFile(tmp, body, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, path);
  } catch {
    // 受限环境拦截 rename 时直写目标文件
    await writeFile(path, body, { encoding: "utf8", mode: 0o600 });
  }
}

/** 配对落库：默认 view；已存在的记录保留原档位（重新配对不改权限）。 */
export async function upsertMobileDevice(device: MobileDevice, baseDir?: string): Promise<MobileDevice[]> {
  const devices = await loadMobileDevices(baseDir);
  const existing = devices.find((d) => d.deviceId === device.deviceId);
  if (existing) return devices;
  devices.push(device);
  await saveMobileDevices(devices, baseDir);
  return devices;
}

export async function setMobileDevicePerm(
  deviceId: string,
  perm: MobilePerm,
  baseDir?: string,
): Promise<MobileDevice | null> {
  const devices = await loadMobileDevices(baseDir);
  const target = devices.find((d) => d.deviceId === deviceId);
  if (!target) return null;
  target.perm = perm;
  await saveMobileDevices(devices, baseDir);
  return target;
}

export async function removeMobileDevice(deviceId: string, baseDir?: string): Promise<boolean> {
  const devices = await loadMobileDevices(baseDir);
  const next = devices.filter((d) => d.deviceId !== deviceId);
  if (next.length === devices.length) return false;
  await saveMobileDevices(next, baseDir);
  return true;
}

/**
 * RPC 执行前的权限解析（TECH §5 执行点）：设备表有记录按记录，
 * 无记录（按手机配对但未落库）默认 view——宁可多确认一次，不给未知设备写权限。
 * 旧版共用密钥（无 mobileId）不走这里，由调用方按 v0.6 行为放行 operate。
 */
export function mobilePermFor(devices: readonly MobileDevice[], deviceId: string): MobilePerm {
  return devices.find((d) => d.deviceId === deviceId)?.perm ?? "view";
}
