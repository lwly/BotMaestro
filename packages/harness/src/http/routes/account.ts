import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

export function createAccountRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.post("/account/register", async (c) => {
    const session = await ctx.account.register(await c.req.json());
    return c.json(session, 201);
  });

  app.post("/account/login", async (c) => {
    const session = await ctx.account.login(await c.req.json());
    return c.json(session);
  });

  app.post("/account/logout", async (c) => {
    const body = await ctx.account.logout();
    return c.json(body);
  });

  app.post("/account/refresh", async (c) => {
    const session = await ctx.account.refresh(await c.req.json());
    return c.json(session);
  });

  /**
   * 当前登录态。未登录返回 200 + `{ authenticated: false, session: null }`
   *（对齐 SessionStatus DTO / 设置页；与 SERVER §6.4「401」草案略有出入，以 DTO 为准）。
   */
  app.get("/account/session", (c) => {
    return c.json(ctx.account.getSessionStatus());
  });

  return app;
}
