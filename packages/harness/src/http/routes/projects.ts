import { Hono } from "hono";
import { ZodError } from "zod";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../middleware/error-handler.js";

export function createProjectRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/projects", (c) => c.json({ projects: ctx.projects.list() }));

  app.post("/projects", async (c) => {
    try {
      const project = await ctx.projects.create(await c.req.json());
      return c.json(project, 201);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "项目数据无效", 400);
      }
      throw err;
    }
  });

  app.get("/projects/:projectId", (c) => {
    const project = ctx.projects.get(c.req.param("projectId"));
    return c.json(project);
  });

  app.patch("/projects/:projectId", async (c) => {
    try {
      const project = await ctx.projects.patch(
        c.req.param("projectId"),
        await c.req.json(),
      );
      return c.json(project);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "项目数据无效", 400);
      }
      throw err;
    }
  });

  app.delete("/projects/:projectId", async (c) => {
    await ctx.projects.delete(c.req.param("projectId"));
    return c.json({ ok: true });
  });

  app.get("/projects/:projectId/sessions", async (c) => {
    const list = await ctx.projects.sessions(c.req.param("projectId"));
    return c.json(list);
  });

  app.post("/projects/:projectId/sessions", async (c) => {
    try {
      const session = await ctx.sessions.create(
        c.req.param("projectId"),
        await c.req.json(),
      );
      return c.json(session, 201);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION", "会话数据无效", 400);
      }
      throw err;
    }
  });

  return app;
}
