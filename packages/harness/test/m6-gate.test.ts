import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DaemonServer } from "@botmaestro/daemon";
import { DaemonProcessHost } from "@botmaestro/driver-core";
import { reconcileDaemonProcs } from "../src/services/daemon-reconcile.js";
import { ChatService } from "../src/services/chat-service.js";
import { OutboxStore } from "../src/persistence/outbox-store.js";
import { AppError } from "../src/http/middleware/error-handler.js";

/**
 * m6 门禁（TECH §15）：daemon 对账一致性 + undelivered 状态机。
 * 全量测试与基线一致由 CI 手动跑（settings-allow-dir、team-flow 抖动为既有环境问题）。
 */

describe("m6 · daemon 对账一致性", () => {
  it("孤儿进程（无认领 owner）被 kill，有主进程保留", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-m6-"));
    const socketPath = join(dir, "daemon.sock");
    const server = new DaemonServer(socketPath);
    await server.listen();
    const host = new DaemonProcessHost(socketPath);
    try {
      // 两个长驻进程：一个 owner 有会话认领，一个无认领
      const keepProc = await host.spawn({
        id: "turn:keep1",
        argv: [process.execPath, "-e", "setInterval(() => {}, 1000);"],
        cwd: process.cwd(),
        purpose: "turn",
        owner: "sess-alive",
      });
      const orphanProc = await host.spawn({
        id: "turn:orphan1",
        argv: [process.execPath, "-e", "setInterval(() => {}, 1000);"],
        cwd: process.cwd(),
        purpose: "turn",
        owner: "sess-gone",
      });
      expect(keepProc.pid).toBeGreaterThan(0);
      expect(orphanProc.pid).toBeGreaterThan(0);

      const registry = {
        requireSession: (id: string) => {
          if (id !== "sess-alive") throw new Error("会话不存在");
          return { id };
        },
        getSession: (id: string) => (id === "sess-alive" ? { id } : null),
      };
      const result = await reconcileDaemonProcs(host, registry as never);

      expect(result.killed).toEqual(["turn:orphan1"]);
      expect(result.kept).toEqual(["turn:keep1"]);
      // SIGKILL 送达是异步的：轮询等孤儿标记为退出（保留在清单供回放，alive:false）
      await vi.waitFor(async () => {
        const list = await host.list();
        expect(list.find((p) => p.id === "turn:orphan1")?.alive).toBe(false);
      }, { timeout: 3000 });
      const list = await host.list();
      expect(list.find((p) => p.id === "turn:keep1")?.alive).toBe(true);
    } finally {
      await host.disconnect();
      await server.close();
    }
  });
});

describe("m6 · undelivered 状态机（TECH §6.1 三段式）", () => {
  function makeChat(dataDir: string, startTurn: () => Promise<{ turnId: string; threadId: string }>) {
    const registry = {
      requireSession: (id: string) => {
        if (id !== "sess-1") throw new AppError("NOT_FOUND", "会话不存在", 404);
        return { id, projectId: "p1", targetType: "bot", targetId: "bot-1" };
      },
      getSession: (id: string) => (id === "sess-1" ? { id, projectId: "p1", targetType: "bot", targetId: "bot-1" } : null),
      requireBot: () => ({ id: "bot-1", name: "B", engine: "codex" }),
      getBot: () => ({ id: "bot-1", name: "B", engine: "codex" }),
      getProject: () => ({ id: "p1", name: "P" }),
    } as never;
    const transcripts = { append: vi.fn(async () => {}), readAll: vi.fn(async () => []) } as never;
    const turns = { startBotTurn: vi.fn(startTurn) } as never;
    return new ChatService(registry, transcripts, turns, {} as never, dataDir);
  }

  it("同 ref 重试闭环：失败落 undelivered → 重试 → receipt", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m6-"));
    let fail = true;
    const chat = makeChat(dataDir, async () => {
      if (fail) throw new AppError("NOT_FOUND", "会话不存在", 404);
      return { turnId: "t-ok", threadId: "sess-1" };
    });

    // 第一次：明确 session-not-found → undelivered
    await expect(chat.sendMessage("sess-1", { text: "你好" }, "ref-m6")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    let entries = await chat.listUndelivered("sess-1");
    expect(entries.map((e) => e.ref)).toEqual(["ref-m6"]);

    // 恢复后同 ref 重试 → receipt，不再出现在 undelivered
    fail = false;
    const retried = await chat.retryUndelivered("sess-1", "ref-m6");
    expect(retried.turnId).toBe("t-ok");
    entries = await chat.listUndelivered("sess-1");
    expect(entries).toEqual([]);
    const store = new OutboxStore(dataDir);
    const latest = await store.latestByRef("sess-1");
    expect(latest.filter((e) => e.ref === "ref-m6")).toHaveLength(1); // 折叠视图
    expect(latest.find((e) => e.ref === "ref-m6")?.status).toBe("receipt");
  });
});
