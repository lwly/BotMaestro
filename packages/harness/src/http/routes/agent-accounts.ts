import { Hono } from "hono";
import { EngineIdSchema } from "@botmaestro/protocol";
import type { AppContext } from "../../app-context.js";

/**
 * 引擎多账号管理 REST（M2-A）：清单/建号/删号/登录。
 * default 账号隐含不返回；凭据只存在于账号目录，接口不回传任何密钥。
 */
export function createAgentAccountRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/engines/:engineId/accounts", async (c) => {
    const parsed = EngineIdSchema.safeParse(c.req.param("engineId"));
    if (!parsed.success) {
      return c.json({ error: { message: `未知引擎：${c.req.param("engineId")}` } }, 400);
    }
    return c.json(await ctx.agentAccounts.list(parsed.data));
  });

  app.post("/engines/:engineId/accounts", async (c) => {
    const parsed = EngineIdSchema.safeParse(c.req.param("engineId"));
    if (!parsed.success) {
      return c.json({ error: { message: `未知引擎：${c.req.param("engineId")}` } }, 400);
    }
    const body = (await c.req.json().catch(() => ({}))) as { label?: unknown; id?: unknown };
    const label = typeof body.label === "string" && body.label.trim() ? body.label.trim() : "";
    if (!label) {
      return c.json({ error: { message: "label 不能为空" } }, 400);
    }
    const id = typeof body.id === "string" ? body.id : undefined;
    const account = await ctx.agentAccounts.create(parsed.data, label, id);
    return c.json({ account });
  });

  app.delete("/engines/:engineId/accounts/:accountId", async (c) => {
    const parsed = EngineIdSchema.safeParse(c.req.param("engineId"));
    if (!parsed.success) {
      return c.json({ error: { message: `未知引擎：${c.req.param("engineId")}` } }, 400);
    }
    const accountId = c.req.param("accountId");
    await ctx.agentAccounts.remove(parsed.data, accountId);
    return c.json({ ok: true, accountId });
  });

  /** 在账号 env 下发起登录；不等待完成，状态经 /engines/status 的 loggedIn 轮询。 */
  app.post("/engines/:engineId/accounts/:accountId/login", async (c) => {
    const parsed = EngineIdSchema.safeParse(c.req.param("engineId"));
    if (!parsed.success) {
      return c.json({ error: { message: `未知引擎：${c.req.param("engineId")}` } }, 400);
    }
    const proc = await ctx.agentAccounts.login(parsed.data, c.req.param("accountId"));
    return c.json({ started: true, pid: proc.pid });
  });

  return app;
}
