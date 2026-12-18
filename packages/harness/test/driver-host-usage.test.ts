import { describe, expect, it, vi } from "vitest";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type { AgentUsage, ApprovalDecision, ProbeResult, RuntimeEvent } from "@botmaestro/protocol";
import { DriverHost, type UsageSnapshot } from "../src/runtime/driver-host.js";

const NOW = 1_790_000_000_000;

function stubDriver(
  engine: EngineDriver["engine"],
  capabilities: EngineDriver["capabilities"],
  usageImpl?: () => Promise<AgentUsage | null>,
): EngineDriver {
  return {
    engine,
    capabilities,
    probe: async (): Promise<ProbeResult> => ({ engine, installed: false, version: null, loggedIn: null }),
    startTurn: async (_ctx: TurnContext, _sink: (ev: RuntimeEvent) => void): Promise<TurnHandle> => ({
      turnId: "t",
      interrupt: async () => {},
    }),
    interrupt: async () => {},
    respondApproval: async (_approvalId: string, _decision: ApprovalDecision) => {},
    ...(usageImpl ? { usage: usageImpl } : {}),
  };
}

const usageOf = (engine: AgentUsage["engine"], usedPercent: number): AgentUsage => ({
  engine,
  windows: [
    { kind: "five-hour", usedPercent, windowStartsAt: NOW - 2 * 3600_000, resetsAt: NOW + 3 * 3600_000 },
  ],
  fetchedAt: NOW,
});

function hostWith(drivers: EngineDriver[]): DriverHost {
  return new DriverHost(new Map(drivers.map((d) => [d.engine, d])));
}

describe("DriverHost.usageAll", () => {
  it("仅调用 capabilities.usageProbe 的引擎，其余进 unsupported", async () => {
    const codexUsage = vi.fn(async () => usageOf("codex", 40));
    const host = hostWith([
      stubDriver("codex", { usageProbe: true, accounts: true, steer: false, interruptSettle: false }, codexUsage),
      stubDriver("cursor", { usageProbe: false, accounts: false, steer: false, interruptSettle: false }),
      stubDriver("deepseek", { usageProbe: false, accounts: false, steer: false, interruptSettle: false }),
    ]);
    const snapshot = await host.usageAll();
    expect(codexUsage).toHaveBeenCalledTimes(1);
    expect(snapshot.usages).toEqual([expect.objectContaining({ engine: "codex" })]);
    // 未注册的引擎同样视为不支持
    expect(snapshot.unsupported.sort()).toEqual(["claude", "codebuddy", "copilot", "cursor", "deepseek", "devin", "gemini", "grok", "kiro", "opencode", "qoder", "qodercn"]);
  });

  it("usage() 返回 null 或抛错时归入 unsupported，不让整次刷新失败", async () => {
    const host = hostWith([
      stubDriver("codex", { usageProbe: true, accounts: true, steer: false, interruptSettle: false }, async () => null),
      stubDriver("deepseek", { usageProbe: true, accounts: false, steer: false, interruptSettle: false }, async () => {
        throw new Error("network");
      }),
    ]);
    const snapshot = await host.usageAll();
    expect(snapshot.usages).toEqual([]);
    expect(snapshot.unsupported.sort()).toEqual(["claude", "codebuddy", "codex", "copilot", "cursor", "deepseek", "devin", "gemini", "grok", "kiro", "opencode", "qoder", "qodercn"]);
    // 缓存已更新
    expect(host.cachedUsage).toBe(snapshot);
  });

  it("并发调用合并为一次刷新（沿用 refreshProbes 的合并模式）", async () => {
    let calls = 0;
    const host = hostWith([
      stubDriver("codex", { usageProbe: true, accounts: true, steer: false, interruptSettle: false }, async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return usageOf("codex", 10);
      }),
    ]);
    const [a, b] = await Promise.all([host.usageAll(), host.usageAll()]);
    expect(calls).toBe(1);
    expect(a).toBe(b);
  });

  it("刷新后通知订阅者（usage.updated）", async () => {
    const host = hostWith([
      stubDriver("codex", { usageProbe: true, accounts: true, steer: false, interruptSettle: false }, async () => usageOf("codex", 40)),
    ]);
    const received: UsageSnapshot[] = [];
    const unsub = host.onUsageUpdated((s) => received.push(s));
    await host.usageAll();
    expect(received).toHaveLength(1);
    expect(received[0]?.usages[0]?.engine).toBe("codex");
    unsub();
    await host.usageAll();
    expect(received).toHaveLength(1);
  });

  it("按账号探测：每个账号各调一次 usage 并回填 account 字段（M2-4）", async () => {
    const seenEnvs: Array<Record<string, string> | undefined> = [];
    const host = hostWith([
      stubDriver("codex", { usageProbe: true, accounts: true, steer: false, interruptSettle: false }, async (env) => {
        seenEnvs.push(env);
        return usageOf("codex", env?.CODEX_HOME ? 70 : 20);
      }),
    ]);
    host.setAccountTargets(async (engine) => {
      expect(engine).toBe("codex");
      return [
        { accountId: undefined, env: {} },
        { accountId: "work", env: { CODEX_HOME: "/tmp/acct-work" } },
      ];
    });
    const snapshot = await host.usageAll();
    expect(seenEnvs).toEqual([{}, { CODEX_HOME: "/tmp/acct-work" }]);
    expect(snapshot.usages).toHaveLength(2);
    // 结果保持目标顺序：default 在前（usedPercent 在 windows[0] 内）
    expect(snapshot.usages[0]).toMatchObject({ engine: "codex", windows: [{ usedPercent: 20 }] });
    expect(snapshot.usages[0]?.account).toBeUndefined();
    expect(snapshot.usages[1]).toMatchObject({ engine: "codex", account: "work", windows: [{ usedPercent: 70 }] });
    expect(snapshot.unsupported.sort()).toEqual(["claude", "codebuddy", "copilot", "cursor", "deepseek", "devin", "gemini", "grok", "kiro", "opencode", "qoder", "qodercn"]);
  });

  it("单账号探测失败不影响其它账号的结果", async () => {
    const host = hostWith([
      stubDriver("codex", { usageProbe: true, accounts: true, steer: false, interruptSettle: false }, async (env) => {
        if (env?.CODEX_HOME) throw new Error("boom");
        return usageOf("codex", 30);
      }),
    ]);
    host.setAccountTargets(async () => [
      { accountId: undefined, env: {} },
      { accountId: "broken", env: { CODEX_HOME: "/tmp/broken" } },
    ]);
    const snapshot = await host.usageAll();
    expect(snapshot.usages).toHaveLength(1);
    expect(snapshot.usages[0]?.engine).toBe("codex");
    expect(snapshot.unsupported.sort()).toEqual(["claude", "codebuddy", "copilot", "cursor", "deepseek", "devin", "gemini", "grok", "kiro", "opencode", "qoder", "qodercn"]);
  });
});
