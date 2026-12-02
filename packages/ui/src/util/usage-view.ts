import {
  agentAdvice,
  quotaVerdict,
  windowPace,
  QUOTA_STALE_MS,
  type AgentUsage,
  type Pace,
  type QuotaAdvice,
  type QuotaState,
  type UsageWindow,
} from "@botmaestro/protocol";

/**
 * 用量卡片视图模型（TECH v0.7 §1.4）：建议与排序在 UI 侧调用 protocol 纯函数，
 * 本模块只做「protocol 结果 → 中文展示」的纯映射，方便单测。
 */

export const QUOTA_STATE_LABEL: Record<QuotaState, string> = {
  ok: "有余量",
  tight: "接近上限",
  exhausted: "已用完",
  unknown: "未知",
};

export const ADVICE_LABEL: Record<QuotaAdvice["kind"], string> = {
  "wait-reset": "5 小时额度即将用完，等重置",
  "slow-down": "长周期额度消耗偏快，建议放慢或换引擎",
  "use-more": "额度快过期还没用完，趁重置前多用",
};

export const WINDOW_KIND_LABEL: Record<UsageWindow["kind"], string> = {
  "five-hour": "5 小时",
  weekly: "每周",
  monthly: "每月",
  custom: "自定义",
};

export type UsageWindowView = {
  window: UsageWindow;
  kindLabel: string;
  usedPercent: number;
  /** 分钟；pace 为 null 时为 null */
  resetsInMin: number | null;
  pace: Pace | null;
  /** pace 的补充说明；null 不显示 */
  paceNote: string | null;
};

export type UsageCardView = {
  engine: string;
  /** 按账号区分；缺省为引擎聚合 */
  account?: string;
  title: string;
  state: QuotaState;
  stateLabel: string;
  /** 读数过时（超过 QUOTA_STALE_MS）不参与建议，标灰 */
  stale: boolean;
  staleLabel: string | null;
  advice: Array<{ kind: QuotaAdvice["kind"]; label: string }>;
  windows: UsageWindowView[];
};

function formatResetsInMin(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`;
}

export function windowToView(window: UsageWindow, now: number): UsageWindowView {
  const pace = windowPace(window, now);
  let paceNote: string | null = null;
  if (pace) {
    if (pace.pace === "over" && pace.runsOutAt !== null) {
      const left = formatResetsInMin(pace.runsOutAt - now);
      paceNote = left ? `照此速率约 ${left}后用完` : "照此速率会在重置前用完";
    } else if (pace.pace === "under" && pace.wastePercent !== null) {
      paceNote = `重置时约浪费 ${Math.round(pace.wastePercent)}%`;
    } else if (pace.pace === "early") {
      paceNote = "窗口刚开始，速率待观察";
    } else if (pace.pace === "even") {
      paceNote = "节奏正常";
    }
  }
  return {
    window,
    kindLabel: WINDOW_KIND_LABEL[window.kind],
    usedPercent: window.usedPercent,
    resetsInMin: window.resetsAt > now ? Math.ceil((window.resetsAt - now) / 60_000) : null,
    pace: pace?.pace ?? null,
    paceNote,
  };
}

/** 一个引擎（或账号）读数 → 卡片视图；windows 为空或过时按 unknown/标灰处理。 */
export function usageToCardView(usage: AgentUsage | undefined, now: number): UsageCardView {
  if (!usage) {
    return {
      engine: "",
      title: "",
      state: "unknown",
      stateLabel: QUOTA_STATE_LABEL.unknown,
      stale: false,
      staleLabel: null,
      advice: [],
      windows: [],
    };
  }
  const verdict = quotaVerdict(usage, now);
  const stale = verdict.stale || now - usage.fetchedAt > QUOTA_STALE_MS;
  const title = usage.account ? `${usage.engine} · ${usage.account}` : usage.engine;
  const windows = usage.windows
    .filter((w) => w.resetsAt > now)
    .map((w) => windowToView(w, now));
  const advice = stale
    ? []
    : agentAdvice(usage, now).map((item) => ({ kind: item.kind, label: ADVICE_LABEL[item.kind] }));
  return {
    engine: usage.engine,
    ...(usage.account ? { account: usage.account } : {}),
    title,
    state: verdict.state,
    stateLabel: QUOTA_STATE_LABEL[verdict.state],
    stale,
    staleLabel: stale ? `读数已过时（>${Math.round(QUOTA_STALE_MS / 60_000)} 分钟），仅供参考` : null,
    advice,
    windows,
  };
}

/** 引擎不支持用量探测时的占位文案。 */
export function unsupportedUsageLabel(engine: string): string {
  return `${engine} 暂不支持用量查询`;
}
