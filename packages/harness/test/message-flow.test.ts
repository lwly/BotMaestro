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
  const dataDir = await mkdtemp(join(tmpdir(), "bm-flow-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir });
  const ctx = await AppContext.create(config);
  return createApp(ctx);
}

describe("M0 vertical slice", () => {
  it("POST session message → transcript runtime lines", async () => {
    const app = await bootApp();
    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    expect(sess.status).toBe(201);
    const { id: sessionId } = (await sess.json()) as { id: string };

    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好 Harness" }),
    });
    expect(post.status).toBe(202);
    const { threadId } = (await post.json()) as { threadId: string };
    // threadId ≡ sessionId
    expect(threadId).toBe(sessionId);

    await new Promise((r) => setTimeout(r, 200));

    const hist = await app.request(`/transcripts/${threadId}`);
    expect(hist.status).toBe(200);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; type?: string }[];
    };
    expect(lines.some((l) => l.kind === "message")).toBe(true);
    expect(
      lines.filter((l) => l.kind === "runtime").length,
    ).toBeGreaterThanOrEqual(2);
  });
});
