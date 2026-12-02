import { describe, expect, it } from "vitest";
import { parseCodexUsage } from "../src/usage.js";

// 形状参照 Codex /wham/usage 实际响应（移植自 antumi codex-usage.test.ts 的样例）。
const body = {
  plan_type: "plus",
  rate_limit: {
    primary_window: { used_percent: 42.5, limit_window_seconds: 300 * 60, reset_at: 1_790_000_000 },
    secondary_window: { used_percent: 10, limit_window_seconds: 10_080 * 60, reset_at: 1_790_500_000 },
  },
};

describe("parseCodexUsage", () => {
  it("读出 5 小时与周窗口，reset_at 秒转毫秒", () => {
    const windows = parseCodexUsage(body);
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatchObject({ kind: "five-hour", usedPercent: 42.5, resetsAt: 1_790_000_000_000 });
    expect(windows[0]?.windowStartsAt).toBe(1_790_000_000_000 - 300 * 60 * 1000);
    expect(windows[1]).toMatchObject({ kind: "weekly", usedPercent: 10, resetsAt: 1_790_500_000_000 });
  });

  it("窗口时长字段缺失时按 primary/secondary 位置回退", () => {
    const windows = parseCodexUsage({
      rate_limit: {
        primary_window: { used_percent: 5, reset_at: 1_790_000_000 },
        secondary_window: { used_percent: 6, reset_at: 1_790_500_000 },
      },
    });
    expect(windows.map((window) => window.kind)).toEqual(["five-hour", "weekly"]);
    expect(windows[0]?.windowStartsAt).toBe(1_790_000_000_000 - 300 * 60 * 1000);
    expect(windows[1]?.windowStartsAt).toBe(1_790_500_000_000 - 10_080 * 60 * 1000);
  });

  it("无重置时间的窗口跳过，坏数据返回空数组", () => {
    expect(
      parseCodexUsage({ rate_limit: { primary_window: { used_percent: 5 } } }),
    ).toEqual([]);
    expect(parseCodexUsage(null)).toEqual([]);
    expect(parseCodexUsage({})).toEqual([]);
    expect(parseCodexUsage({ rate_limit: null })).toEqual([]);
  });

  it("used_percent 越界裁剪到 0..100", () => {
    const windows = parseCodexUsage({
      rate_limit: { primary_window: { used_percent: 120, limit_window_seconds: 18_000, reset_at: 1_790_000_000 } },
    });
    expect(windows[0]?.usedPercent).toBe(100);
  });
});
