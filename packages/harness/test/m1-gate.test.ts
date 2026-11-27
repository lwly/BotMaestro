import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import type { Hono } from "hono";

async function bootHarness(dataDir: string) {
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const ctx = await AppContext.create(loadConfig({ dataDir }));
  return { app: createApp(ctx), ctx };
}

async function countTurnCompleted(app: Hono, threadId: string): Promise<number> {
  const hist = await app.request(`/transcripts/${encodeURIComponent(threadId)}`);
  const { lines } = (await hist.json()) as {
    lines: { kind: string; event?: { type?: string } }[];
  };
  return lines.filter(
    (l) => l.kind === "runtime" && l.event?.type === "turn.completed",
  ).length;
}

async function sendAndWaitTurn(
  app: Hono,
  text: string,
  sessionId?: string,
): Promise<{ turnId: string; threadId: string }> {
  let target = sessionId;
  if (!target) {
    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    expect(sess.status).toBe(201);
    target = ((await sess.json()) as { id: string }).id;
  }
  const before = await countTurnCompleted(app, target);
  const post = await app.request(`/sessions/${target}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  expect(post.status).toBe(202);
  const body = (await post.json()) as { turnId: string; threadId: string };
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const done = await countTurnCompleted(app, body.threadId);
    if (done > before) return body;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`turn did not complete: ${text}`);
}

describe("M1 gate (TECH §15)", () => {
  it("completes 10 sequential turns on one session", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m1-10-"));
    const { app } = await bootHarness(dataDir);
    let threadId = "";
    for (let i = 1; i <= 10; i++) {
      const result = await sendAndWaitTurn(app, `gate round ${i}`, threadId || undefined);
      threadId = result.threadId;
    }
    const hist = await app.request(`/transcripts/${encodeURIComponent(threadId)}`);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; role?: string; text?: string }[];
    };
    const userLines = lines.filter((l) => l.kind === "message" && l.role === "user");
    expect(userLines).toHaveLength(10);
    expect(await countTurnCompleted(app, threadId)).toBe(10);
  });

  it("interrupt stops an in-flight turn", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m1-int-"));
    const { app } = await bootHarness(dataDir);
    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    const { id: sessionId } = (await sess.json()) as { id: string };
    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "interrupt me" }),
    });
    expect(post.status).toBe(202);
    const { turnId, threadId } = (await post.json()) as {
      turnId: string;
      threadId: string;
    };

    const stop = await app.request(`/turns/${turnId}/interrupt`, { method: "POST" });
    expect(stop.status).toBe(200);

    const deadline = Date.now() + 5000;
    let failed = false;
    while (Date.now() < deadline) {
      const hist = await app.request(`/transcripts/${encodeURIComponent(threadId)}`);
      const { lines } = (await hist.json()) as {
        lines: {
          kind: string;
          event?: { type?: string; turnId?: string };
        }[];
      };
      failed = lines.some(
        (l) =>
          l.kind === "runtime" &&
          l.event?.type === "turn.failed" &&
          l.event?.turnId === turnId,
      );
      if (failed) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(failed).toBe(true);
  });

  it("reloads transcript after new Harness boot (same data dir)", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m1-reload-"));
    const first = await bootHarness(dataDir);
    const { threadId } = await sendAndWaitTurn(first.app, "persist this");
    await sendAndWaitTurn(first.app, "and this", threadId);

    const second = await bootHarness(dataDir);
    const hist = await second.app.request(`/transcripts/${encodeURIComponent(threadId)}`);
    expect(hist.status).toBe(200);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; role?: string; text?: string }[];
    };
    const users = lines.filter((l) => l.kind === "message" && l.role === "user");
    expect(users.map((u) => u.text)).toEqual(["persist this", "and this"]);
    expect(await countTurnCompleted(second.app, threadId)).toBe(2);
  });
});
