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
  const dataDir = await mkdtemp(join(tmpdir(), "bm-team-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const ctx = await AppContext.create(loadConfig({ dataDir }));
  return createApp(ctx);
}

describe("teams API", () => {
  it("roster includes seeded team", async () => {
    const app = await bootApp();
    const res = await app.request("/channels/work/roster");
    const body = (await res.json()) as { teams: { team: { id: string } }[] };
    expect(body.teams.some((t) => t.team.id === "squad-dev")).toBe(true);
  });

  it("deletes transcript", async () => {
    const app = await bootApp();
    await app.request("/channels/work/bots/eng/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "temp" }),
    });
    await new Promise((r) => setTimeout(r, 200));
    const del = await app.request("/transcripts/work:eng", { method: "DELETE" });
    expect(del.status).toBe(200);
    const hist = await app.request("/transcripts/work:eng");
    const body = (await hist.json()) as { lines: unknown[] };
    expect(body.lines).toHaveLength(0);
  });
});