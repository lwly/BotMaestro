import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createCapabilityRoutes(ctx: AppContext): Hono {
  const app = new Hono();
  const store = () => ctx.capabilities;

  app.get("/skills", async (c) => c.json({ skills: await store().listSkills() }));

  app.post("/skills", async (c) => {
    try {
      const body = (await c.req.json()) as { path?: unknown };
      if (typeof body.path !== "string" || !body.path.trim()) {
        throw new AppError("VALIDATION", "请填写技能目录", 400);
      }
      const skill = await store().addSkill(body.path);
      return c.json(skill, 201);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "技能数据无效", 400);
      }
      throw err;
    }
  });

  app.delete("/skills/:skillId", async (c) => {
    await store().deleteSkill(c.req.param("skillId"));
    return c.json({ ok: true });
  });

  app.get("/mcp-servers", async (c) =>
    c.json({ servers: await store().listMcpServers() }),
  );

  app.post("/mcp-servers", async (c) => {
    try {
      const server = await store().createMcpServer(await c.req.json());
      return c.json(server, 201);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError(
          "VALIDATION",
          err.issues[0]?.message ?? "MCP 数据无效",
          400,
        );
      }
      throw err;
    }
  });

  app.patch("/mcp-servers/:serverId", async (c) => {
    try {
      const server = await store().patchMcpServer(
        c.req.param("serverId"),
        await c.req.json(),
      );
      return c.json(server);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError(
          "VALIDATION",
          err.issues[0]?.message ?? "MCP 数据无效",
          400,
        );
      }
      throw err;
    }
  });

  app.delete("/mcp-servers/:serverId", async (c) => {
    await store().deleteMcpServer(c.req.param("serverId"));
    return c.json({ ok: true });
  });

  return app;
}
