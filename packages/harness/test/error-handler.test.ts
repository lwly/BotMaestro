import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { errorHandler } from "../src/http/middleware/error-handler.js";

function appWithValidatedBody() {
  const app = new Hono();
  app.onError((err, c) => errorHandler(err, c));
  app.patch("/x", async (c) => {
    const body = z.object({ enabled: z.boolean() }).parse(await c.req.json());
    return c.json(body);
  });
  return app;
}

describe("errorHandler 请求参数兜底", () => {
  it("ZodError 返回 400", async () => {
    const res = await appWithValidatedBody().request("/x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: "yes" }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "VALIDATION", message: "请求参数无效" },
    });
  });

  it("malformed JSON 返回 400", async () => {
    const res = await appWithValidatedBody().request("/x", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "{bad json",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "VALIDATION", message: "请求体不是合法 JSON" },
    });
  });
});
