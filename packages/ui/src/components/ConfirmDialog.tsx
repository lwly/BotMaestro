import { useDialogEscape } from "../hooks/useDialogEscape.js";

type Props = {
  open: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

/**
 * 应用内确认对话框（V7 .confirm：narrow + danger-solid 确认钮，z 26 > 普通 modal 20）：
 * 替代原生 window.confirm（样式统一，且嵌入式 WebView 可靠）。
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "确定",
  busy,
  onConfirm,
  onClose,
}: Props) {
  useDialogEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="modal confirm-layer" role="alertdialog" aria-modal="true">
      <button
        type="button"
        className="modal-backdrop"
        aria-label="关闭"
        onClick={onClose}
      />
      <div className="modal-panel confirm-panel">
        <header className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>
        {message && <p className="confirm-message">{message}</p>}
        <div className="modal-actions">
          <button
            type="button"
            className="danger-solid"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "处理中…" : confirmLabel}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
