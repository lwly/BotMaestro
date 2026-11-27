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
  it("returns 409 when same session has active turn", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-busy-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const ctx = await AppContext.create(loadConfig({ dataDir }));
    const app = createApp(ctx);

    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    expect(sess.status).toBe(201);
    const { id: sessionId } = (await sess.json()) as { id: string };

    const first = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello busy test" }),
    });
    expect(first.status).toBe(202);

    const second = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "again" }),
    });
    expect(second.status).toBe(409);
    const body = (await second.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("THREAD_BUSY");
  });

  it("parallel sessions on the same bot are independent (另一会话不受影响)", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-busy2-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const ctx = await AppContext.create(loadConfig({ dataDir }));
    const app = createApp(ctx);

    const mk = async () => {
      const res = await app.request("/projects/work/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
      });
      return ((await res.json()) as { id: string }).id;
    };
    const busySession = await mk();
    const otherSession = await mk();

    const first = await app.request(`/sessions/${busySession}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "占住线程" }),
    });
    expect(first.status).toBe(202);

    // 同一 Bot 的另一会话 threadId 不同，可并发进行 turn
    const other = await app.request(`/sessions/${otherSession}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "另一会话不受影响" }),
    });
    expect(other.status).toBe(202);
  });
});
