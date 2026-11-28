import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createSettingsRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/settings", async (c) => {
    const settings = await ctx.settings.getEffective();
    const rules = ctx.settings.getApprovalRules();
    return c.json({ settings, approvalRules: rules });
  });

  app.patch("/settings", async (c) => {
    try {
      const settings = await ctx.settings.patch(await c.req.json());
      return c.json({ settings });
    } catch (err) {
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "设置项无效", 400);
      }
      throw err;
    }
  });

  // ── 远程指挥（relay） ─────────────────────────────────────────────

  app.get("/relay/status", (c) => {
    return c.json({
      enabled: ctx.config.relayEnabled,
      connected: ctx.relay?.status === "online",
      status: ctx.relay?.status ?? "disabled",
      url: ctx.config.relayUrl,
      deviceId: ctx.relay?.deviceId ?? null,
    });
  });

  app.post("/relay/pairing-code", async (c) => {
    if (!ctx.relay) {
      throw new AppError(
        "CONFLICT",
        "远程指挥未启用：请以 BOTMAESTRO_RELAY_ENABLED=true 启动 Harness",
        409,
      );
    }
    const pairing = await ctx.relay.createPairingCode();
    return c.json(pairing);
  });

  return app;
}