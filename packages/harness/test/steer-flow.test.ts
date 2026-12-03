import { describe, expect, it, vi } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError } from "../src/http/middleware/error-handler.js";
import { ChatService } from "../src/services/chat-service.js";
import type { DriverHost } from "../src/runtime/driver-host.js";
import type { EngineDriver } from "@botmaestro/driver-core";

function makeChat(opts: {
  activeTurnId?: string;
  interrupt?: () => Promise<{ threadId: string }>;
  waitTurnEnd?: (turnId: string, timeoutMs: number) => Promise<boolean>;
  driver?: EngineDriver;
}) {
  const dataDir = await0();
  function await0(): string {
    return tmpdirSync();
  }
  const dataDirPath = dataDir;

  const registry = {
    requireSession: (id: string) => {
      if (id !== "sess-1") throw new AppError("NOT_FOUND", "会话不存在", 404);
      return { id, projectId: "p1", targetType: "bot", targetId: "bot-1" };
    },
    requireBot: () => ({ id: "bot-1", name: "B", engine: "codex" }),
    getBot: () => ({ id: "bot-1", name: "B", engine: "codex" }),
    getProject: () => ({ id: "p1", name: "P" }),
  } as never;
  const transcripts = {
    append: vi.fn(async () => {}),
    readAll: vi.fn(async () => []),
  } as never;
  const turns = {
    getActive: (id: string) =>
      opts.activeTurnId && id === "sess-1" ? { turnId: opts.activeTurnId } : null,
    interruptTurn: vi.fn(opts.interrupt ?? (async () => ({ threadId: "sess-1" }))),
    waitTurnEnd: vi.fn(opts.waitTurnEnd ?? (async () => true)),
    startBotTurn: vi.fn(async () => ({ turnId: "t-new", threadId: "sess-1" })),
    markSteered: vi.fn(),
  } as never;
  const orchestrator = { runTeamTurn: vi.fn(async () => ({ turnId: "t", threadId: "x" })), abortThread: vi.fn() } as never;
  const drivers = { getDriver: vi.fn(() => opts.driver ?? null) } as never as DriverHost;
  return {
    chat: new ChatService(registry, transcripts, turns, orchestrator, dataDirPath, drivers),
    turns,
  };
}

function tmpdirSync(): string {
  // vitest 环境异步足够；此处用同步占位路径
  return join(tmpdir(), `bm-steer-${Math.random().toString(36).slice(2)}`);
}

describe("steering 三级退化（TECH §7）", () => {
  it("L1 真插话：capabilities.steer 引擎插话成功", async () => {
    const driver = {
      capabilities: { usageProbe: false, accounts: false, steer: true, interruptSettle: false },
      steer: vi.fn(async () => "ok" as const),
    } as never as EngineDriver;
    const { chat, turns } = makeChat({ activeTurnId: "t-active", driver });
    const result = await chat.steer("sess-1", { text: "换个方向" });
    expect(result).toEqual({ mode: "steered", turnId: "t-active" });
    expect(
      (driver.steer as ReturnType<typeof vi.fn>).mock.calls[0],
    ).toEqual(["t-active", "换个方向"]);
    // 不走打断、不走发送
    expect(turns.interruptTurn).not.toHaveBeenCalled();
    expect(turns.startBotTurn).not.toHaveBeenCalled();
  });

  it("L1 引擎拒绝 → steer-refused，不降级重试", async () => {
    const driver = {
      capabilities: { usageProbe: false, accounts: false, steer: true, interruptSettle: false },
      steer: vi.fn(async () => "refused" as const),
    } as never as EngineDriver;
    const { chat, turns } = makeChat({ activeTurnId: "t-active", driver });
    const result = await chat.steer("sess-1", { text: "x" });
    expect(result).toEqual({ mode: "steer-refused", turnId: "t-active" });
    expect(turns.interruptTurn).not.toHaveBeenCalled();
  });

  it("L2 打断并发送：等回合结束后常规发送", async () => {
    const { chat, turns } = makeChat({ activeTurnId: "t-active" });
    const result = await chat.steer("sess-1", { text: "补一句" });
    expect(result).toEqual({ mode: "interrupted-and-sent", turnId: "t-active", newTurnId: "t-new" });
    expect(turns.waitTurnEnd).toHaveBeenCalledWith("t-active", 20_000);
  });

  it("L2 超时 → 普通中断 + 提示，文本不自动发出", async () => {
    const { chat, turns } = makeChat({
      activeTurnId: "t-active",
      waitTurnEnd: async () => false,
    });
    const result = await chat.steer("sess-1", { text: "x" });
    expect(result).toMatchObject({ mode: "interrupted-timeout" });
    expect((result as { note: string }).note).toContain("未自动发送");
    expect(turns.startBotTurn).not.toHaveBeenCalled();
  });

  it("无活跃回合 → NOT_FOUND；text 空 → VALIDATION", async () => {
    const { chat } = makeChat({});
    await expect(chat.steer("sess-1", { text: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { chat: chat2 } = makeChat({ activeTurnId: "t" });
    await expect(chat2.steer("sess-1", { text: "  " })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
