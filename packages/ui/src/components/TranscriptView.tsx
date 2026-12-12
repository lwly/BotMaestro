import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import type { ChatItem } from "../chat-items.js";
import type { PendingApproval } from "../hooks/useHarnessChat.js";
import { ApprovalCard } from "./ApprovalCard.js";
import { Markdown } from "./Markdown.js";
import { MessageMeta } from "./MessageMeta.js";
import { ToolSteps } from "./ToolSteps.js";

/** 消息流日期分隔（V7 .day-sep）：今天 / 昨天 / YYYY-MM-DD；无时间戳返回 null。 */
function dayLabel(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const key = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const now = new Date();
  const day = key(d);
  if (day === key(now)) return "今天";
  if (day === key(new Date(now.getTime() - 86_400_000))) return "昨天";
  return day;
}

export interface TranscriptViewProps {
  items: ChatItem[];
  busy: boolean;
  thinkingSeconds: number;
  pendingApproval: PendingApproval | null;
  onDecideApproval: (decision: "allow_once" | "allow_dir" | "deny") => void;
  /** 空态分支：无项目 / 无会话 / 空会话引导。 */
  hasProject: boolean;
  hasSession: boolean;
  sessionName?: string;
  isTeamSession: boolean;
  suggestions: string[];
  onSuggestion: (text: string) => void;
}

/** 消息流（V7 transcript）：日期分隔 + 气泡 + 思考中 + 审批卡；自带滚动跟随。 */
export function TranscriptView(props: TranscriptViewProps) {
  const {
    items,
    busy,
    thinkingSeconds,
    pendingApproval,
    onDecideApproval,
    hasProject,
    hasSession,
    sessionName,
    isTeamSession,
    suggestions,
    onSuggestion,
  } = props;

  const transcriptRef = useRef<HTMLElement>(null);

  // 消息变化时自动滚到底部（内容在流式增长时持续跟随）
  const lastItem = items[items.length - 1];
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [items.length, lastItem?.text]);

  // 消息流节点：日期分隔（V7 day-sep）+ 消息气泡
  const threadNodes: ReactNode[] = [];
  let lastDay: string | null = null;
  for (const m of items) {
    const label = dayLabel(m.ts);
    if (label && label !== lastDay) {
      threadNodes.push(
        <div className="day-sep" key={`sep-${label}-${m.id}`}>
          <span>{label}</span>
        </div>,
      );
      lastDay = label;
    }
    threadNodes.push(
      <article
        key={m.id}
        className={`bubble ${m.role}${m.memberBotId ? " member" : ""}${m.eventKind === "engine.unavailable" ? " unavailable" : ""}`}
      >
        <span className="role">
          {m.role === "user"
            ? "你"
            : m.memberBotId
              ? `成员 ${m.memberBotId}`
              : m.role === "system"
                ? "系统"
                : "助手"}
        </span>
        {m.images && m.images.length > 0 && (
          <div className="bubble-images">
            {m.images.map((img, i) => (
              <img
                key={i}
                src={`data:${img.mime};base64,${img.base64}`}
                alt="附件图片"
              />
            ))}
          </div>
        )}
        {(m.steps?.length ?? 0) > 0 && (
          <ToolSteps steps={m.steps!} streaming={m.streaming} />
        )}
        {m.text &&
          (m.role === "assistant" ? (
            <Markdown text={m.text} />
          ) : (
            <p>{m.text}</p>
          ))}
        {m.streaming && <span className="typing-caret">▍</span>}
        {!m.streaming && m.role !== "system" && <MessageMeta item={m} />}
      </article>,
    );
  }

  return (
    <main className="transcript" ref={transcriptRef}>
      {!hasProject ? (
        <div className="empty-state">
          <h2>欢迎使用 BotMaestro</h2>
          <p>暂无项目。点左栏「项目」旁的 + 新建一个项目，再在其中创建会话。</p>
        </div>
      ) : !hasSession ? (
        <div className="empty-state">
          <h2>尚无选中会话</h2>
          <p>点左上角「新会话」选择一个 Bot 或小队开始对话。</p>
        </div>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <h2>
            {isTeamSession
              ? "开始与小队协作"
              : `与 ${sessionName} 对话`}
          </h2>
          <p>
            {isTeamSession
              ? "发给本小队的任务由队长接收，成员回报与汇总会在本会话内展示。"
              : `对话将单独保存在本项目下，随时可以开始。`}
          </p>
          <div className="empty-suggest" role="list">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                role="listitem"
                title="点击填入输入框"
                onClick={() => onSuggestion(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="thread">
        {threadNodes}
        {busy && !items.some((m) => m.streaming) && (
          <div className="thinking-row" aria-live="polite">
            <span className="thinking-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            思考中 · {thinkingSeconds}s
          </div>
        )}
        {pendingApproval && (
          <ApprovalCard pending={pendingApproval} onDecide={onDecideApproval} />
        )}
      </div>
    </main>
  );
}
