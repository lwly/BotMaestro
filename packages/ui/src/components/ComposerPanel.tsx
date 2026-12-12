import { useEffect, useRef, useState } from "react";
import type { useHarnessChat } from "../hooks/useHarnessChat.js";
import { ComposerAttach, type ComposerSlash } from "./ComposerAttach.js";
import { Icon } from "./Icon.js";

export interface ComposerPanelProps {
  chat: ReturnType<typeof useHarnessChat>;
  /** ComposerAttach 的重置 key（会话切换时重置技能/MCP 选择面板状态）。 */
  sessionKey: string;
  hasSession: boolean;
  disabled: boolean;
  placeholder: string;
  allowMcp: boolean;
  /** 引擎徽标（titleBot 存在时）：文案 + 不可用态 + title 提示。 */
  engineBadge?: { text: string; unavailable: boolean; title: string };
  onSubmit: () => void;
}

/**
 * V7 composer：编辑行在上、工具栏在下，同一卡片容器。
 * 高度自适应/手动拖拽、图片粘贴/拖入/选择、slash 面板、发送/停止。
 */
export function ComposerPanel(props: ComposerPanelProps) {
  const { chat, sessionKey, hasSession, disabled, placeholder, allowMcp, engineBadge, onSubmit } = props;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const slashRef = useRef<ComposerSlash | null>(null);

  // composer 高度：null = 随内容自适应；数字 = 手动拖拽设定（上下拉高）
  const [composerHeight, setComposerHeight] = useState<number | null>(null);
  const [composerResizing, setComposerResizing] = useState(false);
  const composerDragRef = useRef<{ startY: number; startH: number } | null>(
    null,
  );

  const startComposerResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = composerRef.current;
    if (!el) return;
    composerDragRef.current = {
      startY: e.clientY,
      startH: composerHeight ?? el.offsetHeight,
    };
    setComposerResizing(true);
    document.body.style.userSelect = "none";
    e.preventDefault();
  };

  useEffect(() => {
    if (!composerResizing) return undefined;
    const onMove = (e: PointerEvent) => {
      const drag = composerDragRef.current;
      if (!drag) return;
      // 向上拖增高、向下拖减低
      const next = Math.min(
        420,
        Math.max(72, drag.startH - (e.clientY - drag.startY)),
      );
      setComposerHeight(next);
    };
    const onUp = () => {
      composerDragRef.current = null;
      setComposerResizing(false);
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [composerResizing]);

  // composer 高度：手动拖拽优先，否则随内容自适应多行内容（仅视觉行为）
  // 默认至少 3 行高，避免空内容时输入框过扁
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    if (composerHeight !== null) {
      el.style.height = `${composerHeight}px`;
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 72), 200)}px`;
  }, [chat.draft, composerHeight]);

  return (
    <footer className="composer">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) {
            void chat.addImages(e.target.files);
            e.target.value = "";
          }
        }}
      />
      <div
        className={`composer-card${composerResizing ? " resizing" : ""}`}
      >
        <div
          className={`composer-resize${composerResizing ? " active" : ""}`}
          role="separator"
          aria-label="拖拽调整输入框高度，双击恢复自动"
          title="拖拽调整高度 · 双击恢复自动"
          onPointerDown={startComposerResize}
          onDoubleClick={() => setComposerHeight(null)}
        />
        <ComposerAttach
          key={sessionKey}
          slashRef={slashRef}
          inputRef={composerRef}
          disabled={disabled}
          allowMcp={allowMcp}
          draft={chat.draft}
          onDraft={chat.setDraft}
          skillIds={chat.skillIds}
          mcpServerIds={chat.mcpServerIds}
          onSkillIds={chat.setSkillIds}
          onMcpServerIds={chat.setMcpServerIds}
        />
        {chat.pendingImages.length > 0 && (
          <div className="composer-chips">
            {chat.pendingImages.map((img, i) => (
              <div
                key={`${i}-${img.base64.slice(0, 16)}`}
                className="composer-thumb"
              >
                <img
                  src={`data:${img.mime};base64,${img.base64}`}
                  alt={`附件 ${i + 1}`}
                />
                <button
                  type="button"
                  className="thumb-remove"
                  aria-label="移除图片"
                  onClick={() => chat.removeImage(i)}
                >
                  ✕
                </button>
              </div>
            ))}
            <button
              type="button"
              className="chip-explain"
              title="在输入框填入图片解读提示"
              onClick={() =>
                chat.setDraft(
                  chat.draft.trim()
                    ? `${chat.draft.trimEnd()}\n请解释这张图片。`
                    : "请解释这张图片。",
                )
              }
            >
              解释图片 →
            </button>
          </div>
        )}
        <textarea
          ref={composerRef}
          rows={1}
          placeholder={placeholder}
          value={chat.draft}
          disabled={disabled}
          onChange={(e) => {
            chat.setDraft(e.target.value);
            slashRef.current?.onCaret(
              e.target.selectionStart ?? e.target.value.length,
            );
          }}
          onClick={(e) =>
            slashRef.current?.onCaret(
              e.currentTarget.selectionStart ?? e.currentTarget.value.length,
            )
          }
          onSelect={(e) =>
            slashRef.current?.onCaret(
              e.currentTarget.selectionStart ?? e.currentTarget.value.length,
            )
          }
          onPaste={(e) => {
            const files = [...e.clipboardData.files].filter((f) =>
              f.type.startsWith("image/"),
            );
            if (files.length > 0) {
              e.preventDefault();
              void chat.addImages(files);
            }
          }}
          onDragOver={(e) => {
            if ([...e.dataTransfer.types].includes("Files")) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            const files = [...e.dataTransfer.files].filter((f) =>
              f.type.startsWith("image/"),
            );
            if (files.length > 0) {
              e.preventDefault();
              void chat.addImages(files);
            }
          }}
          onKeyDown={(e) => {
            if (slashRef.current?.onKeyDown(e)) return;
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSubmit();
            }
          }}
        />
        <div className="composer-toolbar">
          <button
            type="button"
            className="tool-btn tool-add"
            title="添加图片"
            aria-label="添加图片"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
          >
            <Icon name="plus" />
          </button>
          {engineBadge && (
            <span
              className={`tool-btn tool-engine${engineBadge.unavailable ? " unavailable" : ""}`}
              title={engineBadge.title}
            >
              <Icon name="cpu" size={14} />
              {engineBadge.text}
              {engineBadge.unavailable ? "（不可用）" : ""}
            </span>
          )}
          <div className="tool-spacer" />
          {(chat.busy || chat.activeTurnId) && (
            <button
              type="button"
              className="tool-btn tool-stop"
              title="停止当前生成"
              disabled={!chat.activeTurnId}
              onClick={() => void chat.stop()}
            >
              <Icon name="stop" size={12} />
              <span>停止</span>
            </button>
          )}
          <button
            type="button"
            className="send-btn"
            aria-label="发送"
            title="发送（Enter）"
            disabled={
              disabled ||
              !hasSession ||
              (!chat.draft.trim() && chat.pendingImages.length === 0)
            }
            onClick={onSubmit}
          >
            <Icon name="arrowUp" size={17} />
          </button>
        </div>
      </div>
    </footer>
  );
}
