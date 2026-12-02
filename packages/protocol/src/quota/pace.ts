import type { EngineId } from "../common.js";
import type { AgentUsage, QuotaState, UsageWindow } from "./types.js";

/**
 * 一个窗口的钱花在它的钟上的相对快慢（移植自 antumi packages/protocol/src/quota-pace.ts，MIT）：
 * over: 照此速率会在重置前用完 · under: 快重置了还剩很多，重置即浪费
 * even: 两者皆非 · early: 窗口刚开始，速率还看不准 · exhausted: 已经触顶。
 */
export type Pace = "exhausted" | "over" | "under" | "even" | "early";

export type WindowPace = {
  window: UsageWindow;
  pace: Pace;
  /** 照目前速率到重置时会到多少；early 时为 null */
  projected: number | null;
  /** 照目前速率何时用完；仅 over 时非 null */
  runsOutAt: number | null;
  /** 重置时会浪费掉多少；仅 under 时非 null */
  wastePercent: number | null;
};

// ── 判定阈值（原值保留自 antumi quota-pace.ts，勿随意改动）──────────────
// 窗口过去不足此时长占比时，一小时的高消耗会被误读成 runaway 速率。
const MIN_ELAPSED = 0.1;
// 只有留出余量才判 over：刚好压线的预测是噪声，不是警告。
const OVER_PROJECTED = 110;
// 只有临近重置才判 under：那时已来不及不被察觉地补回来。
const UNDER_REMAINING = 0.25;
const UNDER_WASTE = 25;
// 用量到多少算 tight（原值保留自 antumi usage.ts usageLevel）。
const TIGHT_PERCENT = 80;

/** 读数超过此时长即过时，不参与建议（原值保留自 antumi usage.ts）。 */
export const QUOTA_STALE_MS = 30 * 60_000;

/** 用量档位：>=80 critical · >=60 warning · 其余 normal（阈值原值保留自 antumi）。 */
export function usageLevel(usedPercent: number): "critical" | "warning" | "normal" {
  if (usedPercent >= TIGHT_PERCENT) return "critical";
  return usedPercent >= 60 ? "warning" : "normal";
}

/** 最接近上限的窗口最先拖停引擎。 */
export function tightestWindow(windows: readonly UsageWindow[]): UsageWindow | null {
  return windows.reduce<UsageWindow | null>(
    (tightest, window) => (!tightest || window.usedPercent > tightest.usedPercent ? window : tightest),
    null
  );
}

export type QuotaVerdict = {
  state: QuotaState;
  window: UsageWindow | null;
  /** 读数过时（fetchedAt 超过 QUOTA_STALE_MS） */
  stale: boolean;
};

/** 一个引擎当前用量的总体判定（语义对齐 antumi usage.ts quotaVerdict，去 model/signed-out 维度）。 */
export function quotaVerdict(usage: AgentUsage | null | undefined, now: number): QuotaVerdict {
  if (!usage || usage.windows.length === 0) {
    return { state: "unknown", window: null, stale: false };
  }
  // 已过重置时间的窗口已重新开始，其百分比是旧周期的。
  const windows = usage.windows.filter((window) => window.resetsAt > now);
  const stale = now - usage.fetchedAt > QUOTA_STALE_MS;
  const window = tightestWindow(windows);
  if (!window) {
    return { state: "ok", window: null, stale };
  }
  if (window.usedPercent >= 100) {
    return { state: "exhausted", window, stale };
  }
  return { state: usageLevel(window.usedPercent) === "critical" ? "tight" : "ok", window, stale };
}

/** 窗口已过重置时间的，无从判断（它已重新开始）。 */
export function windowPace(window: UsageWindow, now: number): WindowPace | null {
  if (window.resetsAt <= now) return null;
  const length = window.resetsAt - window.windowStartsAt;
  const remaining = window.resetsAt - now;
  const elapsed = now - window.windowStartsAt;
  const base = { window, projected: null, runsOutAt: null, wastePercent: null };
  if (length <= 0) return null;
  if (window.usedPercent >= 100) return { ...base, pace: "exhausted" };
  if (elapsed < length * MIN_ELAPSED) return { ...base, pace: "early" };
  const rate = window.usedPercent / elapsed;
  const projected = window.usedPercent + rate * remaining;
  if (projected >= OVER_PROJECTED) {
    return { ...base, pace: "over", projected, runsOutAt: now + (100 - window.usedPercent) / rate };
  }
  const waste = 100 - projected;
  if (remaining <= length * UNDER_REMAINING && waste >= UNDER_WASTE) {
    return { ...base, pace: "under", projected, wastePercent: waste };
  }
  return { ...base, pace: "even", projected };
}

// wait-reset: 5 小时窗口用完了或马上用完，而更长的窗口还有余量
// slow-down: 周窗口或月窗口照此速率会在重置前用完；`at` 是预计用完时间
// use-more: 周窗口或月窗口快重置了还剩 percent 没用，重置即浪费
// 中文展示文案由 UI 层按 kind 自行生成，本模块不携带话术（TECH v0.7 §1.2）。
export type QuotaAdviceKind = "wait-reset" | "slow-down" | "use-more";

export type QuotaAdvice = {
  engine: EngineId;
  account?: string;
  kind: QuotaAdviceKind;
  window: UsageWindow;
  /** kind 相关的时间锚点：wait-reset 是重置时间，slow-down 是预计用完时间 */
  at: number | null;
  /** use-more 时的浪费百分比 */
  percent: number | null;
};

// 5 小时窗口是「会话级」的，其余都是跨会话共享的长窗口。
const longWindow = (window: UsageWindow) => window.kind !== "five-hour";

/** 这个引擎的额度该怎么花，最要紧的在前；无共享窗口触顶时才有话可说。 */
export function agentAdvice(usage: AgentUsage | null | undefined, now: number): QuotaAdvice[] {
  if (!usage || usage.windows.length === 0) return [];
  const verdict = quotaVerdict(usage, now);
  const paces = usage.windows.map((window) => windowPace(window, now)).filter((pace) => pace !== null);
  const advice = (kind: QuotaAdviceKind, window: UsageWindow, fields: Partial<Pick<QuotaAdvice, "at" | "percent">> = {}): QuotaAdvice => ({
    engine: usage.engine,
    ...(usage.account !== undefined ? { account: usage.account } : {}),
    kind,
    window,
    at: null,
    percent: null,
    ...fields,
  });
  // 共享长窗口一旦用完，这个引擎就是用尽了——没有「怎么花」可建议。
  const exhausted = paces.find((pace) => longWindow(pace.window) && pace.pace === "exhausted");
  if (exhausted) return [];
  const out: QuotaAdvice[] = [];
  const session = paces.find((pace) => pace.window.kind === "five-hour");
  const sessionTight =
    session !== undefined &&
    (session.pace === "exhausted" || session.pace === "over" || session.window.usedPercent >= TIGHT_PERCENT);
  if (session && (session.pace === "exhausted" || session.pace === "over")) {
    out.push(advice("wait-reset", session.window, { at: session.window.resetsAt, percent: session.window.usedPercent }));
  }
  const over = paces
    .filter((pace) => longWindow(pace.window) && pace.pace === "over")
    .sort((a, b) => (a.runsOutAt ?? 0) - (b.runsOutAt ?? 0))[0];
  if (over) out.push(advice("slow-down", over.window, { at: over.runsOutAt }));
  const under = paces
    .filter((pace) => longWindow(pace.window) && pace.pace === "under")
    .sort((a, b) => (b.wastePercent ?? 0) - (a.wastePercent ?? 0))[0];
  // 过时的读数可能来自一次爆发之前；过时或 5 小时窗口吃紧时，不催人去花。
  if (under && !verdict.stale && !sessionTight && verdict.state === "ok") {
    out.push(advice("use-more", under.window, { at: under.window.resetsAt, percent: under.wastePercent }));
  }
  return out;
}

/** 建议是否「紧迫」（等重置 / 放慢）：用于排序时压后（语义对齐 antumi quotaAdvicePressed）。 */
export function quotaAdvicePressed(advice: readonly QuotaAdvice[]): boolean {
  return advice.some((item) => item.kind === "wait-reset" || item.kind === "slow-down");
}

/** 一个额度状态的排队位置：有余量在前，unknown 排在用完之前。 */
export const QUOTA_RANK: Record<QuotaState, number> = { ok: 0, tight: 1, unknown: 2, exhausted: 3 };

type Standing = {
  engine: EngineId;
  account?: string;
  state: QuotaState;
  resetsAt: number;
  used: number;
  pressed: boolean;
  expiring: number;
};

function standing(engine: EngineId, usage: AgentUsage | undefined, now: number): Standing {
  const verdict = quotaVerdict(usage, now);
  const advice = agentAdvice(usage, now);
  return {
    engine,
    ...(usage?.account !== undefined ? { account: usage.account } : {}),
    state: verdict.state,
    resetsAt: verdict.window?.resetsAt ?? Number.POSITIVE_INFINITY,
    used: verdict.window?.usedPercent ?? 0,
    pressed: quotaAdvicePressed(advice),
    expiring: advice.find((item) => item.kind === "use-more")?.percent ?? 0,
  };
}

function compare(a: Standing, b: Standing): number {
  const byState = QUOTA_RANK[a.state] - QUOTA_RANK[b.state];
  if (byState !== 0) return byState;
  if (a.state === "exhausted") return a.resetsAt - b.resetsAt;
  if (a.pressed !== b.pressed) return a.pressed ? 1 : -1;
  // 快被浪费掉的额度排在能留住的之前。
  if (a.expiring !== b.expiring) return b.expiring - a.expiring;
  return a.used - b.used;
}

/** 现在最适合用的引擎排最前：有余量 > 不在偏快 > 快过期的剩余额度多 > 用量少；都用完了则最先重置的在前。 */
export function rankAgents(usages: readonly AgentUsage[], engines: readonly EngineId[], now: number): EngineId[] {
  return engines
    .map((engine) => standing(engine, usages.find((usage) => usage.engine === engine && usage.account === undefined), now))
    .sort(compare)
    .map((entry) => entry.engine);
}

export type AgentRecommendation = { engine: EngineId; reason: "expiring" | "room" };

/** 只在明显好于第二名时才给出推荐：两个差不多时挂推荐只是噪声。 */
export function recommendAgent(
  usages: readonly AgentUsage[],
  engines: readonly EngineId[],
  now: number
): AgentRecommendation | null {
  if (engines.length < 2) return null;
  const ranked = engines
    .map((engine) => standing(engine, usages.find((usage) => usage.engine === engine && usage.account === undefined), now))
    .sort(compare);
  const [best, next] = ranked;
  if (!best || !next || best.state === "exhausted" || best.state === "unknown") return null;
  if (best.expiring > 0 && next.expiring === 0) return { engine: best.engine, reason: "expiring" };
  if (QUOTA_RANK[best.state] < QUOTA_RANK[next.state] || (!best.pressed && next.pressed)) {
    return { engine: best.engine, reason: best.expiring > 0 ? "expiring" : "room" };
  }
  return null;
}
