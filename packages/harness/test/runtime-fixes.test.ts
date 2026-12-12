import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SessionMeta } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";
import { ChatService } from "../src/services/chat-service.js";
import { EventHub } from "../src/events/event-hub.js";
import { TranscriptStore } from "../src/persistence/transcript-store.js";
import { TeamOrchestrator } from "../src/runtime/team-orchestrator.js";
import { TurnManager } from "../src/runtime/turn-manager.js";
import type { Registry } from "../src/domain/registry.js";
import type { BotMeta } from "@botmaestro/protocol";

describe("turn slot", () => {
  it("drops the placeholder when startTurn throws", async () => {
    const turns = new TurnManager(
      {
        getDriver: () => ({
          startTurn: async () => {
            throw new Error("no bin");
          },
        }),
      } as never,
      { publish: async () => ({}) } as never,
      { track() {} } as never,
      8,
    );
    const ctx = { threadId: "s1" } as TurnContext;
    const bot = { engine: "codex" } as BotMeta;
    await expect(turns.startBotTurn(ctx, bot)).rejects.toThrow(/no bin/);
    await expect(turns.startBotTurn(ctx, bot)).rejects.toThrow(/no bin/);
  });
});

describe("shutdown keep", () => {
  it("abandonAll 解开槽位但不 interrupt 引擎进程", async () => {
    const turns = new TurnManager(
      {} as never,
      {} as never,
      {} as never,
      8,
    );
    let interrupted = false;
    let listenerRemoved = false;
    const inner = turns as unknown as {
      activeByThread: Map<string, {
        turnId: string;
        threadId: string;
        interrupt: () => Promise<void>;
      }>;
      reattachListeners: Map<string, () => void>;
    };
    inner.activeByThread.set("s1", {
      turnId: "t1",
      threadId: "s1",
      interrupt: async () => {
        interrupted = true;
      },
    });
    inner.reattachListeners.set("s1", () => {
      listenerRemoved = true;
    });

    turns.abandonAll();

    expect(interrupted).toBe(false);
    expect(listenerRemoved).toBe(true);
    expect(turns.activeCount).toBe(0);
  });
});

describe("sse id", () => {
  it("continues from the transcript on the first publish after restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-seq-"));
    const store = new TranscriptStore(dir);
    const threadId = "sess-seq";
    await store.append(threadId, {
      kind: "runtime",
      sseId: "7",
      event: { v: 1, type: "turn.completed", threadId, turnId: "old" },
    });
    const hub = new EventHub(store);
    const [a, b] = await Promise.all([
      hub.publish(threadId, { v: 1, type: "turn.started", threadId, turnId: "n", botId: "b" }),
      hub.publish(threadId, { v: 1, type: "turn.completed", threadId, turnId: "n" }),
    ]);
    expect([a.sseId, b.sseId].sort()).toEqual(["8", "9"]);
  });
});

describe("interrupt", () => {
  it("aborts the team orchestrator from the shared chat method", async () => {
    const aborted: string[] = [];
    const chat = new ChatService(
      { getSession: () => ({ targetType: "team" }) } as unknown as Registry,
      {} as TranscriptStore,
      { interruptTurn: async () => ({ threadId: "s1" }) } as unknown as TurnManager,
      { abortThread: (id: string) => aborted.push(id) } as unknown as TeamOrchestrator,
      "/tmp",
    );
    await chat.interruptTurn("t1");
    expect(aborted).toEqual(["s1"]);

    const botChat = new ChatService(
      { getSession: () => ({ targetType: "bot" }) } as unknown as Registry,
      {} as TranscriptStore,
      { interruptTurn: async () => ({ threadId: "s2" }) } as unknown as TurnManager,
      { abortThread: (id: string) => aborted.push(id) } as unknown as TeamOrchestrator,
      "/tmp",
    );
    await botChat.interruptTurn("t2");
    expect(aborted).toEqual(["s1"]);
  });
});

describe("team orchestration errors", () => {
  it("catches a member start failure instead of crashing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-orch-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    let calls = 0;
    const turns = {
      startBotTurn: async (
        _ctx: unknown,
        _bot: unknown,
        opts?: { onStarted?: (result: { turnId: string; threadId: string; status: "started" }) => void },
      ) => {
        calls += 1;
        if (calls > 1) throw new Error("THREAD_BUSY");
        const result = { turnId: "cap", threadId: "s1", status: "started" as const };
        opts?.onStarted?.(result);
        return result;
      },
      holdThread: () => {},
      releaseThreadHold: () => {},
    } as unknown as TurnManager;
    const registry = {
      getProject: () => ({ id: "work", cwd: "/tmp", sharedPrompt: "" }),
      getBot: (id: string) => ({ id, prompt: "人设", cwd: "/tmp" }),
      requireTeam: () => ({
        id: "squad",
        captainBotId: "cap",
        memberBotIds: ["review"],
      }),
      requireBot: (id: string) => ({ id, prompt: "人设", engine: "codex" }),
    } as unknown as Registry;
    const orch = new TeamOrchestrator(registry, store, turns, hub, dir);
    const session = {
      id: "s1",
      projectId: "work",
      targetId: "squad",
      targetType: "team",
    } as SessionMeta;

    const leaked: unknown[] = [];
    const onLeak = (err: unknown) => leaked.push(err);
    process.on("unhandledRejection", onLeak);
    try {
      await orch.runTeamTurn(session, "请分派");
      await new Promise((r) => setTimeout(r, 30));
      const block = [
        "```botmaestro-assignments",
        JSON.stringify({
          version: 1,
          assignments: [{ memberBotId: "review", brief: "看一下" }],
          summarize: false,
        }),
        "```",
      ].join("\n");
      await hub.publish("s1", {
        v: 1,
        type: "message.delta",
        threadId: "s1",
        turnId: "cap",
        delta: block,
      });
      await hub.publish("s1", {
        v: 1,
        type: "turn.completed",
        threadId: "s1",
        turnId: "cap",
      });
      let seen = false;
      for (let i = 0; i < 20 && !seen; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        const lines = await store.readAll("s1");
        seen = lines.some(
          (line) =>
            line.kind === "runtime" &&
            line.event?.type === "system.note" &&
            line.event.text.includes("THREAD_BUSY"),
        );
        const ended = lines.some(
          (line) => line.kind === "runtime" && line.event?.type === "team.orchestration.completed",
        );
        seen = seen && ended;
      }
      expect(seen).toBe(true);
      expect(leaked).toEqual([]);
    } finally {
      process.off("unhandledRejection", onLeak);
    }
  });
});
