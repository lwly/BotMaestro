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
  it("project session list includes seeded team", async () => {
    const app = await bootApp();
    const res = await app.request("/projects/work/sessions");
    const body = (await res.json()) as {
      sessions: { target: { id: string }; session: { targetType: string } }[];
    };
    expect(
      body.sessions.some(
        (s) => s.session.targetType === "team" && s.target.id === "squad-dev",
      ),
    ).toBe(true);
  });

  it("deletes transcript by sessionId", async () => {
    const app = await bootApp();
    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    const { id: sessionId } = (await sess.json()) as { id: string };
    await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "temp" }),
    });
    await new Promise((r) => setTimeout(r, 200));
    const del = await app.request(`/transcripts/${sessionId}`, { method: "DELETE" });
    expect(del.status).toBe(200);
    const hist = await app.request(`/transcripts/${sessionId}`);
    const body = (await hist.json()) as { lines: unknown[] };
    expect(body.lines).toHaveLength(0);
  });
});
