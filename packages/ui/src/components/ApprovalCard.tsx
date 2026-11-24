import { useEffect, useRef } from "react";
import type { PendingApproval } from "../hooks/useHarnessChat.js";

type Decision = "allow_once" | "allow_dir" | "deny";

type Props = {
  pending: PendingApproval;
  onDecide: (decision: Decision) => void;
};

/** Inline approval card: Tab between actions, Enter/Space activate focused button. */
export function ApprovalCard({ pending, onDecide }: Props) {
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    firstRef.current?.focus();
  }, [pending.approvalId]);

  return (
    <div
      className="approval"
      role="group"
      aria-label={`需要审批：${pending.kind}`}
    >
      <p className="approval-title" id={`approval-title-${pending.approvalId}`}>
        需要审批 · {pending.kind}
      </p>
      <code aria-describedby={`approval-title-${pending.approvalId}`}>
        {pending.summary}
      </code>
      <div className="approval-actions">
        <button
          ref={firstRef}
          type="button"
          onClick={() => onDecide("allow_once")}
        >
          允许一次
        </button>
        <button type="button" onClick={() => onDecide("allow_dir")}>
          允许目录
        </button>
        <button
          type="button"
          className="deny"
          onClick={() => onDecide("deny")}
        >
          拒绝
        </button>
      </div>
    </div>
  );
}
