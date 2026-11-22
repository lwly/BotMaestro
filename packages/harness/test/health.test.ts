import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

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
    expect(body.engines).toHaveLength(3);
  });
});