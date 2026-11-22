import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

async function bootApp() {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-ch-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const ctx = await AppContext.create(loadConfig({ dataDir }));
  return createApp(ctx);
}

describe("channels / bots API", () => {
  it("lists channels and roster", async () => {
    const app = await bootApp();
    const list = await app.request("/channels");
    const body = (await list.json()) as { channels: { id: string }[] };
    expect(body.channels.length).toBeGreaterThanOrEqual(2);

    const roster = await app.request("/channels/work/roster");
    const r = (await roster.json()) as { bots: unknown[]; channelId: string };
    expect(r.channelId).toBe("work");
    expect(r.bots.length).toBeGreaterThanOrEqual(2);
  });

  it("creates bot and attaches to channel", async () => {
    const app = await bootApp();
    const created = await app.request("/bots", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "docs",
        name: "文档官",
        engine: "codex",
      }),
    });
    expect(created.status).toBe(201);

    const attach = await app.request("/channels/work/bots/docs", {
      method: "POST",
    });
    expect(attach.status).toBe(200);

    const lastChannel = await app.request("/channels/work");
    const ch = (await lastChannel.json()) as { botIds: string[] };
    expect(ch.botIds).toContain("docs");
  });

  it("rejects deleting last channel", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-ch-one-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const ctx = await AppContext.create(loadConfig({ dataDir }));
    const app = createApp(ctx);
    const channels = (await (await app.request("/channels")).json()) as {
      channels: { id: string }[];
    };
    for (const ch of channels.channels) {
      if (ch.id !== "work") {
        await app.request(`/channels/${ch.id}`, { method: "DELETE" });
      }
    }
    const del = await app.request("/channels/work", { method: "DELETE" });
    expect(del.status).toBe(400);
  });
});