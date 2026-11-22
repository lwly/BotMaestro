import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

describe("THREAD_BUSY", () => {
  it("returns 409 when same thread has active turn", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-busy-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const ctx = await AppContext.create(loadConfig({ dataDir }));
    const app = createApp(ctx);

    const first = await app.request("/channels/work/bots/eng/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello busy test" }),
    });
    expect(first.status).toBe(202);

    const second = await app.request("/channels/work/bots/eng/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "again" }),
    });
    expect(second.status).toBe(409);
    const body = (await second.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("THREAD_BUSY");
  });
});