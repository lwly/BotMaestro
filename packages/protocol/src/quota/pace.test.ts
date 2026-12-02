import { describe, expect, it } from "vitest";
import { agentAdvice, QUOTA_STALE_MS, rankAgents, recommendAgent, windowPace } from "./pace.js";
import type { AgentUsage, UsageWindow } from "./types.js";

const NOW = 1_790_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// 一个窗口走完了 gone 的比例（fixture 语义移植自 antumi quota-pace.test.ts）。
const weekly = (usedPercent: number, gone: number): UsageWindow => ({
  kind: "weekly",
  usedPercent,
  windowStartsAt: NOW - gone * 7 * DAY,
  resetsAt: NOW + (1 - gone) * 7 * DAY,
});

const fiveHour = (usedPercent: number, gone: number): UsageWindow => ({
  kind: "five-hour",
  usedPercent,
  windowStartsAt: NOW - gone * 5 * HOUR,
  resetsAt: NOW + (1 - gone) * 5 * HOUR,
});

const usage = (engine: AgentUsage["engine"], windows: UsageWindow[], extra: Partial<AgentUsage> = {}): AgentUsage => ({
  engine,
  windows,
  fetchedAt: NOW,
  ...extra,
});

describe("windowPace", () => {
  it("对已过重置时间的窗口不作判断", () => {
    expect(windowPace({ ...weekly(50, 0.5), resetsAt: NOW - 1 }, NOW)).toBeNull();
  });

  it("窗口过去十分之一之前不判断速率", () => {
    expect(windowPace(weekly(30, 0.05), NOW)?.pace).toBe("early");
    expect(windowPace(weekly(100, 0.05), NOW)?.pace).toBe("exhausted");
  });

  it("看出窗口会在重置前用完，以及何时用完", () => {
    const pace = windowPace(weekly(60, 0.4), NOW);
    expect(pace?.pace).toBe("over");
    expect(pace?.projected).toBeCloseTo(150);
    // 2.8 天用掉 60%，剩下的 40% 再 1.87 天用完。
    expect(pace?.runsOutAt).toBeCloseTo(NOW + (40 / 60) * 0.4 * 7 * DAY);
  });

  it("只在临近重置时看出快过期还剩很多", () => {
    const pace = windowPace(weekly(40, 0.85), NOW);
    expect(pace).toMatchObject({ pace: "under" });
    expect(pace?.wastePercent).toBeCloseTo(100 - 40 / 0.85);
    expect(windowPace(weekly(20, 0.5), NOW)?.pace).toBe("even");
    expect(windowPace(weekly(70, 0.9), NOW)?.pace).toBe("even");
  });
});

describe("agentAdvice", () => {
  it("催着把快过期的周额度花掉", () => {
    const advice = agentAdvice(usage("codex", [fiveHour(10, 0.5), weekly(40, 0.85)]), NOW);
    expect(advice).toEqual([expect.objectContaining({ kind: "use-more", at: NOW + 0.15 * 7 * DAY })]);
    expect(advice[0]?.percent).toBeCloseTo(100 - 40 / 0.85);
    expect(advice[0]?.engine).toBe("codex");
  });

  it("读数过时或 5 小时窗口吃紧时不催花", () => {
    expect(agentAdvice(usage("codex", [weekly(40, 0.85)], { fetchedAt: NOW - QUOTA_STALE_MS - 1 }), NOW)).toEqual([]);
    expect(agentAdvice(usage("codex", [fiveHour(85, 0.5), weekly(40, 0.85)]), NOW).map((item) => item.kind)).toEqual(["wait-reset"]);
  });

  it("5 小时等重置、周窗口放慢", () => {
    const advice = agentAdvice(usage("codex", [fiveHour(100, 0.5), weekly(60, 0.4)]), NOW);
    expect(advice.map((item) => item.kind)).toEqual(["wait-reset", "slow-down"]);
    expect(advice[0]?.at).toBe(NOW + 2.5 * HOUR);
  });

  it("用完的窗口和无读数都交给判定", () => {
    expect(agentAdvice(usage("codex", [fiveHour(100, 0.5), weekly(100, 0.5)]), NOW)).toEqual([]);
    expect(agentAdvice(undefined, NOW)).toEqual([]);
  });
});

describe("rankAgents", () => {
  it("有余量排前，快被浪费的额度也排前", () => {
    expect(rankAgents([usage("codex", [weekly(100, 0.5)]), usage("deepseek", [weekly(50, 0.5)])], ["codex", "deepseek"], NOW)).toEqual(["deepseek", "codex"]);
    expect(rankAgents([usage("codex", [weekly(20, 0.5)]), usage("deepseek", [weekly(50, 0.9)])], ["codex", "deepseek"], NOW)).toEqual(["deepseek", "codex"]);
    expect(rankAgents([usage("codex", [weekly(20, 0.5)]), usage("deepseek", [weekly(30, 0.5)])], ["codex", "deepseek"], NOW)).toEqual(["codex", "deepseek"]);
  });

  it("偏快的排在节奏正常的后面", () => {
    expect(rankAgents([usage("codex", [weekly(50, 0.3)]), usage("deepseek", [weekly(60, 0.6)])], ["codex", "deepseek"], NOW)).toEqual(["deepseek", "codex"]);
  });

  it("都用完时最先重置的排前", () => {
    const soon = { ...weekly(100, 0.5), resetsAt: NOW + HOUR };
    expect(rankAgents([usage("codex", [weekly(100, 0.5)]), usage("deepseek", [soon])], ["codex", "deepseek"], NOW)).toEqual(["deepseek", "codex"]);
  });

  it("无读数的引擎按 unknown 排在用完之前", () => {
    expect(rankAgents([usage("codex", [weekly(100, 0.5)])], ["codex", "deepseek"], NOW)).toEqual(["deepseek", "codex"]);
  });
});

describe("recommendAgent", () => {
  it("只在明显更好时才推荐", () => {
    const expiring = usage("deepseek", [weekly(30, 0.9)]);
    expect(recommendAgent([usage("codex", [weekly(20, 0.5)]), expiring], ["codex", "deepseek"], NOW)).toEqual({ engine: "deepseek", reason: "expiring" });
    expect(recommendAgent([usage("codex", [weekly(85, 0.7)]), usage("deepseek", [weekly(30, 0.5)])], ["codex", "deepseek"], NOW)).toEqual({ engine: "deepseek", reason: "room" });
    expect(recommendAgent([usage("codex", [weekly(20, 0.5)]), usage("deepseek", [weekly(30, 0.5)])], ["codex", "deepseek"], NOW)).toBeNull();
    expect(recommendAgent([expiring], ["deepseek"], NOW)).toBeNull();
    expect(recommendAgent([usage("codex", [weekly(100, 0.5)]), usage("deepseek", [weekly(100, 0.5)])], ["codex", "deepseek"], NOW)).toBeNull();
  });
});

describe("quotaVerdict", () => {
  it("无读数为 unknown，触顶 exhausted，>=80 tight，其余 ok", async () => {
    const { quotaVerdict } = await import("./pace.js");
    expect(quotaVerdict(undefined, NOW).state).toBe("unknown");
    expect(quotaVerdict(usage("codex", []), NOW).state).toBe("unknown");
    expect(quotaVerdict(usage("codex", [weekly(100, 0.5)]), NOW).state).toBe("exhausted");
    expect(quotaVerdict(usage("codex", [weekly(85, 0.5)]), NOW).state).toBe("tight");
    expect(quotaVerdict(usage("codex", [weekly(50, 0.5)]), NOW).state).toBe("ok");
    expect(quotaVerdict(usage("codex", [weekly(50, 0.5)], { fetchedAt: NOW - QUOTA_STALE_MS - 1 }), NOW).stale).toBe(true);
  });
});
