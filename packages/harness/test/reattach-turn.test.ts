import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import type { BotMeta } from "@botmaestro/protocol";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type { DaemonProcInfo } from "@botmaestro/protocol";
import { EventHub } from "../src/events/event-hub.js";
import { TranscriptStore } from "../src/persistence/transcript-store.js";
import { TurnManager } from "../src/runtime/turn-manager.js";
import { findOpenTurnId, reattachKeptTurns } from "../src/services/daemon-reconcile.js";
import { AppError } from "../src/http/middleware/error-handler.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

const ctx = (threadId: string): TurnContext =>
  ({ threadId, projectId: "p", botId: "b", system: "", userMessage: "", cwd: "/tmp" }) as TurnContext;
const bot = { engine: "codex", id: "b" } as BotMeta;

/** 可控 driver：startTurn 返回永不自行结束的回合（turnId 递增唯一）；interrupt 发 turn.failed。 */
function hangingDriver(interrupted: string[]): EngineDriver {
  let seq = 0;
  return {
    engine: "codex",
    capabilities: {},
    async startTurn(ctxParam: TurnContext, sink: (ev: RuntimeEvent) => void): Promise<TurnHandle> {
      const turnId = `t-${++seq}`;
      sink({ v: 1, type: "turn.started", threadId: ctxParam.threadId, turnId, botId: "b" });
      return {
        turnId,
        interrupt: async () => {
          interrupted.push(turnId);
          sink({
            v: 1,
            type: "turn.failed",
            threadId: ctxParam.threadId,
            turnId,
            code: "INTERRUPTED",
            messageZh: "用户已停止生成",
          });
        },
      };
    },
    interrupt: async (turnId: string) => {
      interrupted.push(turnId);
    },
    respondApproval: async () => {},
  } as unknown as EngineDriver;
}

describe("TurnManager.reattach（M4-1 R6）", () => {
  it("回挂后 getActive/interruptTurn 可用；turn.completed 到达释放槽位", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-reattach-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    const interrupted: string[] = [];
    const driver = hangingDriver(interrupted);
    const turns = new TurnManager(
      { getDriver: () => driver } as never,
      hub,
      { track() {} } as never,
      8,
    );

    expect(turns.reattach("s1", "t1", driver)).toBe(true);
    expect(turns.getActive("s1")).toEqual({ turnId: "t1" });

    // 已占用槽位拒绝重复回挂
    expect(turns.reattach("s1", "t2", driver)).toBe(false);
    expect(turns.getActive("s1")).toEqual({ turnId: "t1" });

    // interruptTurn 经回挂的 driver.interrupt 生效并释放槽位
    const res = await turns.interruptTurn("t1");
    expect(res).toEqual({ threadId: "s1" });
    expect(interrupted).toEqual(["t1"]);
    expect(turns.getActive("s1")).toBeNull();

    // 再次回挂：终结事件经 hub 监听释放槽位（turn.reattached 已落盘）
    expect(turns.reattach("s1", "t1", driver)).toBe(true);
    await hub.publish("s1", { v: 1, type: "turn.completed", threadId: "s1", turnId: "t1" });
    await sleep(20);
    expect(turns.getActive("s1")).toBeNull();

    const lines = await store.readAll("s1");
    expect(
      lines.some(
        (l) => l.kind === "runtime" && l.event?.type === "turn.reattached" && l.event?.turnId === "t1",
      ),
    ).toBe(true);
  });

  it("回挂槽位上 markSteered 宽限窗口语义保持", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-reattach-steer-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    const driver = hangingDriver([]);
    const turns = new TurnManager(
      { getDriver: () => driver } as never,
      hub,
      { track() {} } as never,
      8,
    );
    expect(turns.reattach("s1", "t1", driver)).toBe(true);
    turns.markSteered("t1");
    await hub.publish("s1", { v: 1, type: "turn.completed", threadId: "s1", turnId: "t1" });
    await sleep(20);
    // 窗口内结束：延迟 3s 宽限释放，此刻槽位仍在
    expect(turns.getActive("s1")).toEqual({ turnId: "t1" });
  });
});

describe("排队队列（M4-1 R7，TurnManager 层）", () => {
  it("busy 时入队，队首轮次结束后自动出队；超限抛 TOO_MANY_TURNS", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-queue-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    const interrupted: string[] = [];
    const driver = hangingDriver(interrupted);
    // maxGlobalActiveTurns=2：活跃上限 2，同时是 per-session 队列上限
    const turns = new TurnManager(
      { getDriver: () => driver } as never,
      hub,
      { track() {} } as never,
      2,
    );

    const first = await turns.startBotTurn(ctx("s1"), bot);
    expect(first.status).toBe("started");

    const queued1 = await turns.startBotTurn(ctx("s1"), bot, { queue: true });
    expect(queued1.status).toBe("queued");
    expect(queued1.queuePosition).toBe(1);
    const queued2 = await turns.startBotTurn(ctx("s1"), bot, { queue: true });
    expect(queued2.status).toBe("queued");
    expect(queued2.queuePosition).toBe(2);

    await expect(turns.startBotTurn(ctx("s1"), bot, { queue: true })).rejects.toMatchObject({
      code: "TOO_MANY_TURNS",
      status: 429,
    });

    // 打断队首：释放槽位并自动出队启动 queued1（turnId 递增：t-1, t-2, t-3）
    await turns.interruptTurn(first.turnId);
    await sleep(30);
    expect(turns.getActive("s1")?.turnId).toBe("t-2");

    // queued 轮次结束后继续出队
    await turns.interruptTurn("t-2");
    await sleep(30);
    expect(turns.getActive("s1")?.turnId).toBe("t-3");

    await turns.interruptTurn("t-3");
    await sleep(30);
    expect(turns.getActive("s1")).toBeNull();
  });

  it("单会话队列上限与全局并发上限分开配置", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-queue-limit-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    const turns = new TurnManager(
      { getDriver: () => hangingDriver([]) } as never,
      hub,
      { track() {} } as never,
      1,
      3,
    );

    await turns.startBotTurn(ctx("s1"), bot);
    await expect(turns.startBotTurn(ctx("s1"), bot, { queue: true })).resolves.toMatchObject({
      status: "queued",
      queuePosition: 1,
    });
    await expect(turns.startBotTurn(ctx("s1"), bot, { queue: true })).resolves.toMatchObject({
      status: "queued",
      queuePosition: 2,
    });
    await expect(turns.startBotTurn(ctx("s1"), bot, { queue: true })).resolves.toMatchObject({
      status: "queued",
      queuePosition: 3,
    });
    await expect(turns.startBotTurn(ctx("s1"), bot, { queue: true })).rejects.toMatchObject({
      code: "TOO_MANY_TURNS",
      status: 429,
    });
  });

  it("全局并发满时 queue:true 也入队，释放后启动已排队会话", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-queue-global-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    const driver = hangingDriver([]);
    const turns = new TurnManager(
      { getDriver: () => driver } as never,
      hub,
      { track() {} } as never,
      1,
    );

    const first = await turns.startBotTurn(ctx("s1"), bot);
    const queued = await turns.startBotTurn(ctx("s2"), bot, { queue: true });
    expect(queued.status).toBe("queued");
    expect(queued.turnId).toMatch(/^queued-/);

    await turns.interruptTurn(first.turnId);
    await vi.waitFor(() => {
      expect(turns.getActive("s2")?.turnId).toBe("t-2");
    });
    expect(turns.getActive("s1")).toBeNull();
    await turns.interruptTurn("t-2");
  });

  it("排队上下文工厂在出队启动时才求值", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-queue-factory-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    const driver = hangingDriver([]);
    const turns = new TurnManager(
      { getDriver: () => driver } as never,
      hub,
      { track() {} } as never,
      1,
    );

    let resolves = 0;
    const input = {
      threadId: "s1",
      resolve: () => {
        resolves += 1;
        return { ...ctx("s1"), userMessage: "queued" };
      },
    };
    const first = await turns.startBotTurn(ctx("s1"), bot);
    await turns.startBotTurn(input, bot, { queue: true });
    expect(resolves).toBe(0);

    await turns.interruptTurn(first.turnId);
    await vi.waitFor(() => {
      expect(turns.getActive("s1")?.turnId).toBe("t-2");
    });
    expect(resolves).toBe(1);
    await turns.interruptTurn("t-2");
  });

  it("排队消息可用排队 turnId 取消并写入终态", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-queue-cancel-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    const turns = new TurnManager(
      { getDriver: () => hangingDriver([]) } as never,
      hub,
      { track() {} } as never,
      1,
    );

    const first = await turns.startBotTurn(ctx("s1"), bot);
    const queued = await turns.startBotTurn(ctx("s2"), bot, { queue: true });
    await turns.interruptTurn(queued.turnId);

    const lines = await store.readAll("s2");
    expect(
      lines.some(
        (line) =>
          line.kind === "runtime" &&
          line.event.type === "turn.failed" &&
          line.event.turnId === queued.turnId &&
          line.event.code === "CANCELLED",
      ),
    ).toBe(true);

    await turns.interruptTurn(first.turnId);
    await sleep(30);
    expect(turns.getActive("s2")).toBeNull();
  });

  it("startTurn resolve 前收到终结事件也释放槽位", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-early-terminal-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    let finishStart: (() => void) | undefined;
    const driver = {
      engine: "codex",
      capabilities: {},
      startTurn(ctxParam: TurnContext, sink: (ev: RuntimeEvent) => void): Promise<TurnHandle> {
        sink({
          v: 1,
          type: "turn.completed",
          threadId: ctxParam.threadId,
          turnId: "t-early",
        });
        return new Promise((resolve) => {
          finishStart = () => resolve({ turnId: "t-early", interrupt: async () => {} });
        });
      },
      interrupt: async () => {},
      respondApproval: async () => {},
    } as unknown as EngineDriver;
    const turns = new TurnManager(
      { getDriver: () => driver } as never,
      hub,
      { track() {} } as never,
      1,
    );

    const pending = turns.startBotTurn(ctx("s1"), bot);
    // 等槽位真正释放（activeCount 归零）：getActive 在启动窗口内
    // 本就返回 null（turnId 未回填），不能用来判断释放。
    await vi.waitFor(() => {
      expect(turns.activeCount).toBe(0);
    });
    finishStart!();
    await expect(pending).resolves.toMatchObject({ turnId: "t-early" });
    expect(turns.getActive("s1")).toBeNull();
    expect(turns.activeCount).toBe(0);
  });

  it("排队轮次启动失败时补发 turn.failed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-queue-fail-"));
    const store = new TranscriptStore(dir);
    const hub = new EventHub(store);
    let calls = 0;
    const driver = {
      engine: "codex",
      capabilities: {},
      async startTurn(ctxParam: TurnContext, sink: (ev: RuntimeEvent) => void): Promise<TurnHandle> {
        calls += 1;
        if (calls > 1) {
          throw new AppError("ENGINE_UNAVAILABLE", "未检测到 codex Driver", 503);
        }
        sink({ v: 1, type: "turn.started", threadId: ctxParam.threadId, turnId: "t-leader", botId: "b" });
        return { turnId: "t-leader", interrupt: async () => {} };
      },
      interrupt: async () => {},
      respondApproval: async () => {},
    } as unknown as EngineDriver;
    const turns = new TurnManager(
      { getDriver: () => driver } as never,
      hub,
      { track() {} } as never,
      2,
    );

    const first = await turns.startBotTurn(ctx("s1"), bot);
    await turns.startBotTurn(ctx("s1"), bot, { queue: true });
    await turns.interruptTurn(first.turnId);

    await vi.waitFor(async () => {
      const lines = await store.readAll("s1");
      expect(
        lines.some(
          (line) =>
            line.kind === "runtime" &&
            line.event.type === "turn.failed" &&
            line.event.turnId.startsWith("queued-") &&
            line.event.code === "ENGINE_UNAVAILABLE",
        ),
      ).toBe(true);
    });
  });
});

describe("reattachKeptTurns（M4-1 R6，daemon 对账回挂）", () => {
  it("keep 的存活 turn 进程按 transcript 未终结 turn 回挂", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-kept-"));
    const store = new TranscriptStore(dir);
    // sess-a：t-open 未终结；sess-b：回合已终结（无可认领）
    await store.append("sess-a", {
      kind: "runtime",
      sseId: "1",
      event: { v: 1, type: "turn.started", threadId: "sess-a", turnId: "t-open", botId: "eng" },
    });
    await store.append("sess-b", {
      kind: "runtime",
      sseId: "1",
      event: { v: 1, type: "turn.started", threadId: "sess-b", turnId: "t-done", botId: "eng" },
    });
    await store.append("sess-b", {
      kind: "runtime",
      sseId: "2",
      event: { v: 1, type: "turn.completed", threadId: "sess-b", turnId: "t-done" },
    });
    expect(await findOpenTurnId(store, "sess-a")).toBe("t-open");
    expect(await findOpenTurnId(store, "sess-b")).toBeNull();

    const reattachCalls: Array<{ threadId: string; turnId: string }> = [];
    const registry = {
      getSession: (id: string) =>
        id === "sess-a" || id === "sess-b"
          ? { id, targetType: "bot", targetId: "eng" }
          : undefined,
      getBot: () => ({ id: "eng", engine: "codex" }),
    } as never;
    const driver = hangingDriver([]);
    const reattached = await reattachKeptTurns(
      {
        turns: {
          reattach: (threadId: string, turnId: string) => {
            reattachCalls.push({ threadId, turnId });
            return true;
          },
        },
        transcripts: store,
        registry,
        getDriver: () => driver,
      },
      [
        { id: "turn:1", pid: 1, purpose: "turn", owner: "sess-a", alive: true },
        { id: "turn:2", pid: 2, purpose: "probe", owner: "sess-a", alive: true },
        { id: "turn:3", pid: 3, purpose: "turn", owner: "sess-b", alive: true },
        { id: "turn:4", pid: 4, purpose: "turn", owner: "sess-gone", alive: true },
        { id: "turn:5", pid: 5, purpose: "turn", owner: "sess-a", alive: false },
        { id: "turn:6", pid: 6, purpose: "turn", owner: "session:turn:6", alive: true },
      ] as DaemonProcInfo[],
    );

    expect(reattached).toEqual(["sess-a"]);
    expect(reattachCalls).toEqual([{ threadId: "sess-a", turnId: "t-open" }]);
  });
});
