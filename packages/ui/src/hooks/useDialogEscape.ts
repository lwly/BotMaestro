import { useEffect, useRef } from "react";

/**
 * Esc 分层关闭（V7 P1-3）：所有弹层经模块级栈注册，Esc 只关栈顶一层。
 * 层级顺序即打开顺序：slash 面板（ComposerAttach 键盘处理，不进栈）→
 * 确认弹窗 → 菜单 → 普通弹窗。App 端会话菜单通过 escapeStackDepth()
 * 判断是否有弹窗层，有则让位给弹窗。
 */
type EscapeEntry = { close: () => void };

const escapeStack: EscapeEntry[] = [];

let escapeListenerBound = false;

function bindEscapeListener(): void {
  if (escapeListenerBound || typeof window === "undefined") return;
  escapeListenerBound = true;
  window.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    const top = escapeStack[escapeStack.length - 1];
    if (!top) return;
    event.preventDefault();
    top.close();
  });
}

/** 当前弹窗层深度（>0 表示有弹窗持有 Esc）。 */
export function escapeStackDepth(): number {
  return escapeStack.length;
}

/** Close dialog-mode modals on Escape — only the topmost layer (PRD §8 a11y, V7 P1-3). */
export function useDialogEscape(open: boolean, onClose: () => void): void {
  bindEscapeListener();
  // 用 ref 读回调，避免内联函数变化导致条目重排（保持按打开顺序分层）
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const entry: EscapeEntry = { close: () => closeRef.current() };
    escapeStack.push(entry);
    return () => {
      const index = escapeStack.indexOf(entry);
      if (index >= 0) escapeStack.splice(index, 1);
    };
  }, [open]);
}
