import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";
import { isRelayUrlAllowed } from "../../services/relay/relay-url.js";
import { AppError } from "../middleware/error-handler.js";

export function createSettingsRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/settings", async (c) => {
    const settings = await ctx.settings.getEffective();
    const rules = ctx.settings.getApprovalRules();
    return c.json({ settings, approvalRules: rules });
  });

  app.patch("/settings", async (c) => {
    const settings = await ctx.settings.patch(await c.req.json());
    return c.json({ settings });
  });

  // ── 远程指挥（relay） ─────────────────────────────────────────────

  app.get("/relay/status", async (c) => {
    return c.json({
      enabled: ctx.relay !== null,
      connected: ctx.relay?.status === "online",
      status: ctx.relay?.status ?? "disabled",
      url: await ctx.settings.getRelayUrl(),
      deviceId: ctx.relay?.deviceId ?? null,
    });
  });

  /** 设置页修改云端地址：持久化覆盖 + 立即按新地址重连。 */
  app.put("/relay/url", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      url?: unknown;
    } | null;
    const url = typeof body?.url === "string" ? body.url.trim() : "";
    if (!isRelayUrlAllowed(url)) {
      throw new AppError("VALIDATION", "非本机中转必须使用 wss://", 400);
    }
    const effective = await ctx.settings.setRelayUrl(url);
    if (ctx.relay) {
      await ctx.relay.applyUrl(effective);
    }
    return c.json({
      enabled: ctx.relay !== null,
      connected: ctx.relay?.status === "online",
      status: ctx.relay?.status ?? "disabled",
      url: effective,
      deviceId: ctx.relay?.deviceId ?? null,
    });
  });

  app.post("/relay/pairing-code", async (c) => {
    const relay = await ctx.ensureRelay();
    await relay.waitForOnline();
    const pairing = await relay.createPairingCode();
    return c.json(pairing);
  });

  return app;
}