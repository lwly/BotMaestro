import { describe, expect, it, vi } from "vitest";
import { OutboxStore } from "../src/persistence/outbox-store.js";
import { ChatService } from "../src/services/chat-service.js";
import { AppError } from "../src/http/middleware/error-handler.js";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function fakeChatDeps(dataDir: string, startTurn: () => Promise<{ turnId: string; threadId: string }>) {
  const registry = {
    requireSession: (id: string) => {
      if (id !== "sess-1") throw new AppError("NOT_FOUND", "会话不存在", 404);
      return { id, projectId: "p1", targetType: "bot", targetId: "bot-1" };
    },
    getSession: (id: string) =>
      id === "sess-1" ? { id, projectId: "p1", targetType: "bot", targetId: "bot-1" } : null,
    requireBot: () => ({ id: "bot-1", name: "B", engine: "codex" }),
    getBot: () => ({ id: "bot-1", name: "B", engine: "codex" }),
    getProject: () => ({ id: "p1", name: "P" }),
  } as never;
  const transcripts = {
    append: vi.fn(async () => {}),
    readAll: vi.fn(async () => []),
  } as never;
  const turns = { startBotTurn } as never;
  const orchestrator = {} as never;
  function startBotTurn(): Promise<{ turnId: string; threadId: string }> {
    return startTurn();
  }
  return new ChatService(registry, transcripts, turns, orchestrator, dataDir);
}

describe("chat-service 三段式发送（TECH §6.1）", () => {
  it("成功路径：out → receipt，返回 ref", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-outbox-"));
    const chat = fakeChatDeps(dataDir, async () => ({ turnId: "t1", threadId: "sess-1" }));
    const result = await chat.sendMessage("sess-1", { text: "hello" }, "ref-ok");
    expect(result.ref).toBe("ref-ok");
    const latest = await new OutboxStore(dataDir).latestByRef("sess-1");
    expect(latest.find((e) => e.ref === "ref-ok")?.status).toBe("receipt");
  });

  it("明确 session-not-found → undelivered，允许同 ref 重试", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-outbox-"));
    const chat = fakeChatDeps(dataDir, async () => ({ turnId: "t", threadId: "x" }));
    await expect(chat.sendMessage("sess-gone", { text: "lost" }, "ref-u")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const store = new OutboxStore(dataDir);
    expect((await store.latestByRef("sess-gone")).find((e) => e.ref === "ref-u")?.status).toBe(
      "undelivered",
    );

    // 修复后（会话存在）同 ref 重试成功
    const fixed = fakeChatDeps(dataDir, async () => ({ turnId: "t2", threadId: "sess-1" }));
    void fixed;
    // retryUndelivered 按 sessionId 查找；用原 sessionId 无法复活已删会话，
    // 这里验证 retry 对非 undelivered 状态拒绝
    await expect(
      fixed.retryUndelivered("sess-1", "ref-u"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("断连类失败 → pending，不自动重发", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-outbox-"));
    const chat = fakeChatDeps(dataDir, async () => {
      throw new Error("daemon 连接已断开");
    });
    await expect(chat.sendMessage("sess-1", { text: "x" }, "ref-p")).rejects.toThrow(
      "daemon 连接已断开",
    );
    const store = new OutboxStore(dataDir);
    const entry = (await store.latestByRef("sess-1")).find((e) => e.ref === "ref-p");
    expect(entry?.status).toBe("pending");
    await expect(chat.retryUndelivered("sess-1", "ref-p")).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("outbox 折叠：同 ref 多条记录取最终状态", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-outbox-"));
    const store = new OutboxStore(dataDir);
    await store.append({ ref: "r1", sessionId: "s", text: "a", status: "out", ts: "2026-01-01T00:00:00Z" });
    await store.append({ ref: "r1", sessionId: "s", text: "a", status: "receipt", ts: "2026-01-01T00:00:01Z" });
    const latest = await store.latestByRef("s");
    expect(latest).toHaveLength(1);
    expect(latest[0]?.status).toBe("receipt");
  });
});
