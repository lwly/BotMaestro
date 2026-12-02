import { describe, expect, it } from "vitest";
import { unsupportedUsageLabel, usageToCardView, windowToView } from "../src/util/usage-view.js";
import type { AgentUsage, UsageWindow } from "@botmaestro/protocol";

const NOW = 1_790_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const window = (overrides: Partial<UsageWindow> = {}): UsageWindow => ({
  kind: "five-hour",
  usedPercent: 40,
  windowStartsAt: NOW - 2 * HOUR,
  resetsAt: NOW + 3 * HOUR,
  ...overrides,
});

const usage = (windows: UsageWindow[], extra: Partial<AgentUsage> = {}): AgentUsage => ({
  engine: "codex",
  windows,
  fetchedAt: NOW,
  ...extra,
});

describe("usage-view 视图映射", () => {
  it("窗口视图：kind 中文标签 + pace 说明", () => {
    const view = windowToView(window({ usedPercent: 90 }), NOW);
    expect(view.kindLabel).toBe("5 小时");
    expect(view.pace).toBe("over");
    expect(view.paceNote).toContain("后用完");
    expect(windowToView(window({ usedPercent: 30 }), NOW).paceNote).toBe("节奏正常");
    expect(
      windowToView(
        window({ usedPercent: 5, windowStartsAt: NOW - 0.4 * HOUR, resetsAt: NOW + 4.6 * HOUR }),
        NOW,
      ).paceNote,
    ).toBe("窗口刚开始，速率待观察");
  });

  it("under 窗口给出浪费百分比提示", () => {
    const view = windowToView(
      window({ kind: "weekly", usedPercent: 40, windowStartsAt: NOW - 0.85 * 7 * DAY, resetsAt: NOW + 0.15 * 7 * DAY }),
      NOW,
    );
    expect(view.pace).toBe("under");
    expect(view.paceNote).toContain("浪费");
  });

  it("健康读数 → ok 卡片，无建议", () => {
    const card = usageToCardView(usage([window({ usedPercent: 40 })]), NOW);
    expect(card.state).toBe("ok");
    expect(card.stateLabel).toBe("有余量");
    expect(card.stale).toBe(false);
    expect(card.advice).toEqual([]);
    expect(card.title).toBe("codex");
    expect(card.account).toBeUndefined();
  });

  it("触顶 → exhausted + 等重置建议；按账号标题", () => {
    const card = usageToCardView(usage([window({ usedPercent: 100 })], { account: "work" }), NOW);
    expect(card.state).toBe("exhausted");
    expect(card.title).toBe("codex · work");
    expect(card.account).toBe("work");
    expect(card.advice.map((a) => a.kind)).toEqual(["wait-reset"]);
  });

  it("快过期剩很多 → use-more 建议；偏快 → slow-down", () => {
    const under = usageToCardView(
      usage([
        window({ kind: "weekly", usedPercent: 40, windowStartsAt: NOW - 0.85 * 7 * DAY, resetsAt: NOW + 0.15 * 7 * DAY }),
      ]),
      NOW,
    );
    expect(under.advice.map((a) => a.kind)).toEqual(["use-more"]);

    const over = usageToCardView(
      usage([window({ kind: "weekly", usedPercent: 60, windowStartsAt: NOW - 0.4 * 7 * DAY, resetsAt: NOW + 0.6 * 7 * DAY })]),
      NOW,
    );
    expect(over.advice.map((a) => a.kind)).toEqual(["slow-down"]);
  });

  it("过时读数标灰且不给建议", () => {
    const card = usageToCardView(
      usage([window({ usedPercent: 100 })], { fetchedAt: NOW - 31 * 60_000 }),
      NOW,
    );
    expect(card.stale).toBe(true);
    expect(card.staleLabel).toContain("过时");
    expect(card.advice).toEqual([]);
  });

  it("undefined 读数与不支持引擎占位", () => {
    expect(usageToCardView(undefined, NOW).state).toBe("unknown");
    expect(unsupportedUsageLabel("cursor")).toContain("cursor");
    expect(unsupportedUsageLabel("cursor")).toContain("暂不支持");
  });
});
