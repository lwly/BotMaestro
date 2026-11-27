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
  const dataDir = await mkdtemp(join(tmpdir(), "bm-approval-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir, approvalTimeoutMs: 60_000 });
  const ctx = await AppContext.create(config);
  return createApp(ctx);
}

describe("approval + interrupt", () => {
  it("approves mock command and completes turn", async () => {
    const app = await bootApp();
    const sess = await app.request("/projects/work/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "bot", targetId: "eng" }),
    });
    const { id: sessionId } = (await sess.json()) as { id: string };
    const post = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "请执行审批测试" }),
    });
    expect(post.status).toBe(202);
    const { threadId } = (await post.json()) as { threadId: string };

    await new Promise((r) => setTimeout(r, 80));

    const hist = await app.request(`/transcripts/${threadId}`);
    const { lines } = (await hist.json()) as {
      lines: { kind: string; event?: { type?: string; approvalId?: string } }[];
    };
    const required = lines.find(
      (l) => l.kind === "runtime" && l.event?.type === "approval.required",
    );
    expect(required?.event?.approvalId).toBeTruthy();

    const approvalId = required!.event!.approvalId!;
    const decide = await app.request(`/approvals/${approvalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "allow_once" }),
    });
    expect(decide.status).toBe(200);

    await new Promise((r) => setTimeout(r, 120));

    const hist2 = await app.request(`/transcripts/${threadId}`);
    const body2 = (await hist2.json()) as {
      lines: { kind: string; event?: { type?: string } }[];
    };
    expect(
      body2.lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "approval.resolved",
      ),
    ).toBe(true);
    expect(
      body2.lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "turn.completed",
      ),
    ).toBe(true);
  });
});
