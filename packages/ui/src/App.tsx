import { useHarnessChat } from "./hooks/useHarnessChat.js";

export function App() {
  const chat = useHarnessChat();

  return (
    <div className="shell">
      <header className="top">
        <div>
          <h1>BotMaestro</h1>
          <p className="meta">
            工作 · 工程助手（{chat.botId}）· thread{" "}
            <code>{chat.threadId}</code>
          </p>
        </div>
        <div
          className={`status ${chat.connected ? "ok" : "bad"}`}
          title={chat.version ? `Harness ${chat.version}` : "未连接"}
        >
          {chat.connected ? "已连接 Harness" : "未连接"}
        </div>
      </header>

      <main className="transcript">
        {chat.items.length === 0 && (
          <p className="empty">发送消息以开始（M0 单 Bot 聊天）。</p>
        )}
        {chat.items.map((m) => (
          <article key={m.id} className={`bubble ${m.role}`}>
            <span className="role">{m.role === "user" ? "你" : "助手"}</span>
            <p>{m.text}</p>
            {m.streaming && <span className="cursor">▍</span>}
          </article>
        ))}
      </main>

      {chat.pendingApproval && (
        <div className="approval">
          <p className="approval-title">需要审批 · {chat.pendingApproval.kind}</p>
          <code>{chat.pendingApproval.summary}</code>
          <div className="approval-actions">
            <button type="button" onClick={() => void chat.decideApproval("allow_once")}>
              允许一次
            </button>
            <button
              type="button"
              className="deny"
              onClick={() => void chat.decideApproval("deny")}
            >
              拒绝
            </button>
          </div>
        </div>
      )}

      {chat.error && <div className="toast">{chat.error}</div>}

      <footer className="composer">
        <textarea
          rows={2}
          placeholder="输入消息…"
          value={chat.draft}
          disabled={!chat.connected || chat.busy}
          onChange={(e) => chat.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void chat.submit();
            }
          }}
        />
        <button
          type="button"
          className="secondary"
          disabled={!chat.connected || !chat.activeTurnId}
          onClick={() => void chat.stop()}
        >
          停止
        </button>
        <button
          type="button"
          disabled={!chat.connected || chat.busy || !chat.draft.trim()}
          onClick={() => void chat.submit()}
        >
          {chat.busy ? "生成中…" : "发送"}
        </button>
      </footer>
    </div>
  );
}