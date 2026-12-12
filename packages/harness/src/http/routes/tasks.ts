import { Hono } from "hono";
import type { AppContext } from "../../app-context.js";

/** 任务看板 REST（TECH v0.7 §3）：创建/流转/启动/评审/放弃。 */
export function createTaskRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/tasks", (c) => {
    const projectId = c.req.query("projectId");
    return c.json({ tasks: ctx.tasks.list(projectId) });
  });

  app.post("/tasks", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.projectId !== "string" || typeof body.title !== "string") {
      return c.json({ error: { message: "projectId/title 不能为空" } }, 400);
    }
    const task = await ctx.tasks.create({
      projectId: body.projectId,
      title: body.title,
      ...(typeof body.detail === "string" ? { detail: body.detail } : {}),
      ...(body.targetType === "team" || body.targetType === "bot" ? { targetType: body.targetType } : {}),
      ...(typeof body.targetId === "string" ? { targetId: body.targetId } : { targetId: "" }),
      ...(Array.isArray(body.deps)
        ? { deps: body.deps as Array<{ taskId: string; branch?: string }> }
        : {}),
    });
    return c.json({ task });
  });

  app.get("/tasks/:taskId", (c) => c.json({ task: ctx.tasks.get(c.req.param("taskId")) }));

  app.post("/tasks/:taskId/moves", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { to?: string; note?: string } | null;
    const to = body?.to;
    if (to !== "pending" && to !== "planning" && to !== "running" && to !== "review" && to !== "done" && to !== "discarded") {
      return c.json({ error: { message: "to 须为合法任务状态" } }, 400);
    }
    const task = await ctx.tasks.move(c.req.param("taskId"), to, body?.note);
    return c.json({ task });
  });

  app.post("/tasks/:taskId/start", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { repoDir?: string };
    const task = await ctx.tasks.start(c.req.param("taskId"), body.repoDir ? { repoDir: body.repoDir } : {});
    return c.json({ task });
  });

  // M5-1 两阶段：setup（建 worktree/写宿主会话 cwd，状态不变）→ check（预检→running）
  app.post("/tasks/:taskId/setup", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { repoDir?: string };
    const task = await ctx.tasks.setup(c.req.param("taskId"), body.repoDir ? { repoDir: body.repoDir } : {});
    return c.json({ task });
  });

  app.post("/tasks/:taskId/check", async (c) => {
    const task = await ctx.tasks.check(c.req.param("taskId"));
    return c.json({ task });
  });

  // M5-1：TaskChange 计算（相对 baseSha 的 commits/dirtyFiles/diffStat，结果缓存到任务）
  app.get("/tasks/:taskId/change", async (c) => {
    ctx.tasks.get(c.req.param("taskId")); // 统一 404 语义
    const change = await ctx.tasks.computeChange(c.req.param("taskId"));
    return c.json({ change, task: ctx.tasks.get(c.req.param("taskId")) });
  });

  app.post("/tasks/:taskId/review", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { verdict?: string; note?: string } | null;
    if (body?.verdict !== "accept" && body?.verdict !== "revise" && body?.verdict !== "redo") {
      return c.json({ error: { message: "verdict 须为 accept|revise|redo" } }, 400);
    }
    const result = await ctx.tasks.review(c.req.param("taskId"), body.verdict, body.note);
    return c.json(result);
  });

  app.post("/tasks/:taskId/discard", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const task = await ctx.tasks.discard(c.req.param("taskId"), body.reason ?? "");
    return c.json({ task });
  });

  return app;
}

/** 定时任务 REST（TECH v0.7 §8）。 */
export function createScheduleRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/schedules", (c) => c.json({ schedules: ctx.scheduler.list() }));

  app.post("/schedules", async (c) => {
    const record = await ctx.scheduler.create(await c.req.json().catch(() => null));
    return c.json({ schedule: record });
  });

  app.patch("/schedules/:scheduleId", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { enabled?: boolean } | null;
    if (typeof body?.enabled !== "boolean") {
      return c.json({ error: { message: "enabled 须为布尔" } }, 400);
    }
    return c.json({ schedule: await ctx.scheduler.setEnabled(c.req.param("scheduleId"), body.enabled) });
  });

  app.delete("/schedules/:scheduleId", async (c) => {
    await ctx.scheduler.remove(c.req.param("scheduleId"));
    return c.json({ ok: true });
  });

  return app;
}
