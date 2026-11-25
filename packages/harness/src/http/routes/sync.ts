import { Hono } from "hono";
import {
  DeleteCloudDataRequestSchema,
  DeleteCloudDataResponseSchema,
} from "@botmaestro/protocol";
import type { AppContext } from "../../app-context.js";

export function createSyncRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get("/sync/status", (c) => {
    return c.json(ctx.sync.getStatus());
  });

  app.get("/sync/policy", (c) => {
    return c.json(ctx.sync.getPolicy());
  });

  app.patch("/sync/policy", async (c) => {
    const status = await ctx.sync.patchPolicy(await c.req.json());
    return c.json(status);
  });

  app.post("/sync/run", async (c) => {
    let body: unknown = {};
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }
    const res = ctx.sync.requestRun(body);
    return c.json(res, 202);
  });

  app.post("/sync/cloud-data/delete", async (c) => {
    let body: unknown = {};
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }
    const parsed = DeleteCloudDataRequestSchema.parse(body ?? {});
    const result = await ctx.sync.deleteCloudData(parsed);
    return c.json(DeleteCloudDataResponseSchema.parse(result));
  });

  return app;
}
