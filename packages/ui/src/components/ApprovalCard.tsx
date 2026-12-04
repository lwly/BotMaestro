import { useEffect, useRef, useState } from "react";
import type { PendingApproval } from "../hooks/useHarnessChat.js";
import { APPROVAL_MS } from "../hooks/useHarnessChat.js";

type Decision = "allow_once" | "allow_dir" | "deny";

type Props = {
  pending: PendingApproval;
  onDecide: (decision: Decision) => void;
};

/** 剩余时间 → mm:ss（向上取整，与每秒 tick 对齐）。 */
function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${mm}:${String(ss).padStart(2, "0")}`;
}

/**
 * 审批卡（V7 .approval 重写）：warn 描边 + 3px 左色条 + warn-soft 底；
 * 头部 warn 图标 + 标题 + mm:ss 倒计时胶囊（<30s 转 danger）；
 * mono 摘要块；三按钮（允许一次 primary / 允许目录 / 拒绝 danger）；
 * hint「超时将默认拒绝」；裁决后（或本地倒计时归零后）压缩为单行 .done 态。
 * 超时自动 deny 的 RPC 由 App.tsx 的超时 effect 触发（本组件只做视觉归零）。
 */
export function ApprovalCard({ pending, onDecide }: Props) {
  const firstRef = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => Date.now());
  // 本地裁决记录：点击后立即禁用按钮并压缩为 done 态（防竞态双发）
  const [decided, setDecided] = useState<Decision | null>(null);

  useEffect(() => {
    firstRef.current?.focus();
  }, [pending.approvalId]);

  // 切换审批请求时重置本地裁决态
  useEffect(() => {
    setDecided(null);
  }, [pending.approvalId]);

  // 倒计时每秒 tick（与原型 cdTimer 同构）
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const remainingMs = APPROVAL_MS - (now - pending.receivedAt);
  const expired = remainingMs <= 0;
  const low = !expired && remainingMs <= 30_000;
  const done = decided !== null || expired;

  const decide = (decision: Decision) => {
    if (decided !== null || expired) return;
    setDecided(decision);
    onDecide(decision);
  };

  if (done) {
    const ok = decided === "allow_once" || decided === "allow_dir";
    const label = expired
      ? "已超时自动拒绝"
      : decided === "allow_once"
        ? "已允许一次"
        : decided === "allow_dir"
          ? "已允许目录"
          : "已拒绝";
    return (
      <div className="approval done" role="status">
        <span className={ok ? "ap-ic-ok" : "ap-ic-bad"} aria-hidden="true">
          {ok ? "✓" : "✕"}
        </span>
        <code>{pending.summary}</code>
        <span className="ap-done-label">{label}</span>
      </div>
    );
  }

  return (
    <div
      className="approval"
      role="group"
      aria-label={`需要审批：${pending.kind}`}
    >
      <div className="ap-head" id={`approval-title-${pending.approvalId}`}>
        <span className="ap-ic" aria-hidden="true">
          ⚠
        </span>
        需要审批 · {pending.kind}
        <span className={`ap-cd${low ? " low" : ""}`} aria-live="off">
          {formatCountdown(remainingMs)}
        </span>
      </div>
      <code aria-describedby={`approval-title-${pending.approvalId}`}>
        {pending.summary}
      </code>
      <div className="ap-row">
        <button
          ref={firstRef}
          type="button"
          className="ap-allow"
          disabled={decided !== null}
          onClick={() => decide("allow_once")}
        >
          允许一次
        </button>
        <button
          type="button"
          className="ap-dir"
          disabled={decided !== null}
          onClick={() => decide("allow_dir")}
        >
          允许目录
        </button>
        <button
          type="button"
          className="ap-deny"
          disabled={decided !== null}
          onClick={() => decide("deny")}
        >
          拒绝
        </button>
      </div>
      <p className="hint">超时将默认拒绝</p>
    </div>
  );
}
