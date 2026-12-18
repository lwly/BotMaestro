import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

describe("GET /openapi.json", () => {
  it("returns OpenAPI document", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-openapi-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const config = loadConfig({ dataDir });
    const ctx = await AppContext.create(config);
    const app = createApp(ctx);
    const res = await app.request("/openapi.json");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { openapi: string; paths: object };
    expect(body.openapi).toBe("3.1.0");
    expect(body.paths).toHaveProperty("/health");
  });
});

describe("GET /health", () => {
  it("returns ok and engines", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-health-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const config = loadConfig({ dataDir });
    const ctx = await AppContext.create(config);
    const app = createApp(ctx);
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      engines: { engine: string }[];
    };
    expect(body.ok).toBe(true);
    expect(body.engines).toHaveLength(13);
  });
});

describe("GET /engines/status", () => {
  it("returns five-engine probe summary from registered drivers", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-engines-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const config = loadConfig({ dataDir });
    const ctx = await AppContext.create(config);
    const app = createApp(ctx);
    const res = await app.request("/engines/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      engines: Array<{
        engine: string;
        installed: boolean;
        detail?: string;
      }>;
    };
    expect(body.engines.map((e) => e.engine)).toEqual([
      "cursor",
      "codex",
      "codebuddy",
      "deepseek",
      "devin",
      "claude",
      "opencode",
      "kiro",
      "copilot",
      "qoder",
      "qodercn",
      "grok",
      "gemini",
    ]);
    for (const engine of body.engines) {
      expect(typeof engine.installed).toBe("boolean");
      expect(engine.detail).not.toBe("Driver 未注册（M0 占位）");
    }
  });
});