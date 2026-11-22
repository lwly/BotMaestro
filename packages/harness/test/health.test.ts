import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { DriverHost } from "../src/runtime/driver-host.js";

describe("GET /health", () => {
  it("returns ok and engines", async () => {
    const config = loadConfig({ dataDir: "/tmp/botmaestro-test" });
    const app = createApp(config, new DriverHost());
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