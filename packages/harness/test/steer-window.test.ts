import { describe, expect, it, vi } from "vitest";
import { EventHub } from "../src/events/event-hub.js";
import { TurnManager } from "../src/runtime/turn-manager.js";
import type { DriverHost } from "../src/runtime/driver-host.js";
import type { PermissionBroker } from "../src/runtime/permission-broker.js";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type { ProbeResult, RuntimeEvent } from "@botmaestro/protocol";

function makeTurnManager(opts: { onSink?: (sink: (ev: RuntimeEvent) => void) => void }) {
  const hub = new EventHub({ append: vi.fn(async () => {}) } as never);
  const driver: EngineDriver = {
    engine: "codex",
    capabilities: { usageProbe: false, accounts: false, steer: true, interruptSettle: false },
    probe: async (): Promise<ProbeResult> => ({ engine: "codex", installed: true, version: null, loggedIn: null }),
    startTurn: async (ctx: TurnContext, sink: (ev: RuntimeEvent) => void): Promise<TurnHandle> => {
      opts.onSink?.(sink);
      return { turnId: "t-1", interrupt: async () => {} };
    },
    interrupt: async () => {},
  };
  const driverHost = { getDriver: () => driver } as never as DriverHost;
  const broker = { track: vi.fn() } as never as PermissionBroker;
  const tm = new TurnManager(driverHost, hub, broker, 8);
  return { tm, hub };
}

const CTX = { threadId: "sess-1", userMessage: "x", cwd: "/tmp", role: "captain" } as never as TurnContext;

describe("steering L1 unsettled 窗口（TECH §7）", () => {
  it("无窗口：回合结束立即释放槽位", async () => {
    const { tm } = makeTurnManager({
      onSink: (sink) => {
        sink({ v: 1, type: "turn.started", threadId: "sess-1", turnId: "t-1" });
        sink({ v: 1, type: "turn.completed", threadId: "sess-1", turnId: "t-1" });
      },
    });
    await tm.startBotTurn(CTX, { id: "b", name: "B", engine: "codex" } as never);
    await vi.waitFor(() => expect(tm.getActive("sess-1")).toBeNull());
  });

  it("markSteered 后窗口内结束事件：延迟宽限 3s 才释放", async () => {
    const sinks: Array<(ev: RuntimeEvent) => void> = [];
    const { tm } = makeTurnManager({ onSink: (sink) => sinks.push(sink) });
    await tm.startBotTurn(CTX, { id: "b", name: "B", engine: "codex" } as never);
    tm.markSteered("t-1");

    // 回合在窗口内结束
    for (const sink of sinks) {
      sink({ v: 1, type: "turn.started", threadId: "sess-1", turnId: "t-1" });
      sink({ v: 1, type: "turn.completed", threadId: "sess-1", turnId: "t-1" });
    }
    await vi.waitFor(async () => {
      // publish 是异步落盘，等事件进入 releaseIfTerminal
    });
    await new Promise((r) => setTimeout(r, 50));
    // 宽限期内仍未释放
    expect(tm.getActive("sess-1")).not.toBeNull();
    await new Promise((r) => setTimeout(r, 3200));
    expect(tm.getActive("sess-1")).toBeNull();
  });
});
