import { useEffect } from "react";

/** toast 下一步动作（V7 .toast-act）。 */
export type ToastAction = { label: string; onAction: () => void };

/** toast 状态（id 用于 key：重挂载即重置自动消失计时）。 */
export type ToastState = {
  id: number;
  message: string;
  action?: ToastAction;
};

type Props = {
  /** 当前 toast（非空时渲染）。 */
  toast: ToastState;
  onDismiss: () => void;
};

/**
 * 通用 toast（V7 .toast）：底部居中浮层，2.6s 自动消失；
 * 可带下一步动作按钮（如 Bot 创建后「立即建会话」）。
 */
export function Toast({ toast, onDismiss }: Props) {
  const { action } = toast;
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, 2600);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <div className="toast" role="status" aria-live="polite">
      <span className="toast-text">{toast.message}</span>
      {action && <ToastActionButton action={action} onDone={onDismiss} />}
      <button
        type="button"
        className="toast-close"
        aria-label="关闭提示"
        onClick={onDismiss}
      >
        ✕
      </button>
    </div>
  );
}

function ToastActionButton({
  action,
  onDone,
}: {
  action: ToastAction;
  onDone: () => void;
}) {
  return (
    <button
      type="button"
      className="toast-act"
      onClick={() => {
        action.onAction();
        onDone();
      }}
    >
      {action.label}
    </button>
  );
}
