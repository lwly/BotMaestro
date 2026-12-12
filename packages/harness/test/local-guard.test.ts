import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

const TOKEN = "ab".repeat(32);

async function boot() {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-guard-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const ctx = await AppContext.create(loadConfig({ dataDir, apiToken: TOKEN }));
  return createApp(ctx);
}

describe("local API guard", () => {
  it("rejects a non-loopback Host even with the token", async () => {
    const app = await boot();
    const res = await app.request("http://evil.example/projects", {
      headers: { "x-botmaestro-token": TOKEN },
    });
    expect(res.status).toBe(403);
  });

  it("requires the startup token on API calls and lets /health through", async () => {
    const app = await boot();
    const health = await app.request("http://127.0.0.1/health");
    expect(health.status).toBe(200);

    const denied = await app.request("http://127.0.0.1/projects");
    expect(denied.status).toBe(401);

    const allowed = await app.request("http://127.0.0.1/projects", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(allowed.status).toBe(200);
  });
  it("只有 SSE 路由接受 query token，普通 API 不认 query token", async () => {
    const app = await boot();
    const denied = await app.request(`http://127.0.0.1/projects?token=${TOKEN}`);
    expect(denied.status).toBe(401);

    const missingSession = await app.request(
      `http://127.0.0.1/sessions/sess-missing/events?token=${TOKEN}`,
    );
    expect(missingSession.status).not.toBe(401);
  });

  it("header 优先于 query token", async () => {
    const app = await boot();
    const res = await app.request(`http://127.0.0.1/projects?token=wrong`, {
      headers: { "x-botmaestro-token": TOKEN },
    });
    expect(res.status).toBe(200);
  });

});
