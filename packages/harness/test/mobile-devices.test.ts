import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mobileMethodAllowed } from "@botmaestro/protocol";
import {
  loadMobileDevices,
  mobilePermFor,
  removeMobileDevice,
  setMobileDevicePerm,
  upsertMobileDevice,
  type MobileDevice,
} from "../src/persistence/mobile-devices.js";

async function tmpHome(): Promise<string> {
  return mkdtemp(join(tmpdir(), "bm-mobile-"));
}

const phone = (overrides: Partial<MobileDevice> = {}): MobileDevice => ({
  deviceId: "mob-1",
  label: "我的手机",
  perm: "view",
  pairedAt: "2026-12-02T10:00:00.000Z",
  ...overrides,
});

describe("mobile-devices 设备表（TECH v0.7 §5）", () => {
  it("配对落库默认 view，重复配对不改档位", async () => {
    const dir = await tmpHome();
    await upsertMobileDevice(phone(), dir);
    await upsertMobileDevice(phone({ perm: "operate", pairedAt: "2026-12-03T00:00:00.000Z" }), dir);
    const devices = await loadMobileDevices(dir);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ deviceId: "mob-1", perm: "view", pairedAt: "2026-12-02T10:00:00.000Z" });
  });

  it("升降档与解绑（电脑端确认路径）", async () => {
    const dir = await tmpHome();
    await upsertMobileDevice(phone(), dir);
    await upsertMobileDevice(phone({ deviceId: "mob-2" }), dir);

    const updated = await setMobileDevicePerm("mob-1", "operate", dir);
    expect(updated?.perm).toBe("operate");
    expect(await setMobileDevicePerm("nope", "operate", dir)).toBeNull();

    expect(await removeMobileDevice("mob-2", dir)).toBe(true);
    expect(await removeMobileDevice("mob-2", dir)).toBe(false);
    const devices = await loadMobileDevices(dir);
    expect(devices.map((d) => d.deviceId)).toEqual(["mob-1"]);
  });

  it("权限解析：有记录按记录，无记录默认 view", () => {
    const devices = [phone({ perm: "operate" }), phone({ deviceId: "mob-2", perm: "view" })];
    expect(mobilePermFor(devices, "mob-1")).toBe("operate");
    expect(mobilePermFor(devices, "mob-2")).toBe("view");
    expect(mobilePermFor(devices, "unknown")).toBe("view");
  });

  it("执行点组合校验：view 档读可以、写拒绝；operate 档全放行；白名单外一律拒绝", () => {
    // view 档
    expect(mobileMethodAllowed("history", "view")).toBe(true);
    expect(mobileMethodAllowed("send_message", "view")).toBe(false);
    // operate 档
    expect(mobileMethodAllowed("send_message", "operate")).toBe(true);
    expect(mobileMethodAllowed("resolve_approval", "operate")).toBe(true);
    // 白名单外
    expect(mobileMethodAllowed("usage_probe" as never, "operate")).toBe(false);
  });
});
