import { Hono } from "hono";
import { MobilePermSchema } from "@botmaestro/protocol";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";
import {
  loadMobileDevices,
  removeMobileDevice,
  setMobileDevicePerm,
} from "../../persistence/mobile-devices.js";

/**
 * 手机设备权限管理（TECH v0.7 §5，M2-B）：
 * 查看设备列表 / 升降档（电脑端确认即 PATCH）/ 电脑端主动解绑。
 * 手机端不可调用这些端点（本机 REST + local-guard 保护）。
 */
export function createMobileDeviceRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/mobile/devices", async (c) => {
    return c.json({ devices: await loadMobileDevices() });
  });

  /** 升降档即电脑端确认（UI 设备页点「允许操作」触发）。 */
  app.patch("/mobile/devices/:deviceId", async (c) => {
    const deviceId = c.req.param("deviceId");
    const body = (await c.req.json().catch(() => null)) as { perm?: unknown } | null;
    const parsed = MobilePermSchema.safeParse(body?.perm);
    if (!parsed.success) {
      throw new AppError("VALIDATION", "perm 须为 view | operate", 400);
    }
    const updated = await setMobileDevicePerm(deviceId, parsed.data);
    if (!updated) {
      throw new AppError("NOT_FOUND", "设备不存在", 404);
    }
    return c.json({ device: updated });
  });

  /** 电脑端主动解绑：删设备表记录 + 本地内容密钥。 */
  app.delete("/mobile/devices/:deviceId", async (c) => {
    const deviceId = c.req.param("deviceId");
    const removed = await removeMobileDevice(deviceId);
    if (!removed) {
      throw new AppError("NOT_FOUND", "设备不存在", 404);
    }
    await ctx.relay?.unbindMobile(deviceId);
    return c.json({ ok: true, deviceId });
  });

  return app;
}
