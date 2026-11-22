import { engineLabel } from "./api.js";
import { useHarnessChat } from "./hooks/useHarnessChat.js";
import { useWorkspace } from "./hooks/useWorkspace.js";

export function App() {
  const ws = useWorkspace();
  const chat = useHarnessChat(ws.channelId, ws.contact);
  const activeChannel = ws.channels.find((c) => c.id === ws.channelId);
  const title =
    ws.contact.kind === "team"
      ? (ws.activeTeam?.name ?? "小队")
      : (ws.activeBot?.name ?? "Bot");

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-head">
          <strong>BotMaestro</strong>
          <span className={`dot ${ws.connected ? "on" : ""}`} title={ws.version} />
        </div>

        <div className="section-label">频道</div>
        <div className="channel-tabs">
          {ws.channels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className={ch.id === ws.channelId ? "active" : ""}
              onClick={() => void ws.selectChannel(ch.id)}
            >
              {ch.name}
            </button>
          ))}
        </div>

        <div className="section-label">小队</div>
        <ul className="bot-list team-list">
          {ws.roster?.teams.map((entry) => (
            <li key={entry.threadId}>
              <button
                type="button"
                className={
                  ws.contact.kind === "team" &&
                  ws.contact.teamId === entry.team.id
                    ? "active"
                    : ""
                }
                onClick={() => ws.selectTeam(entry.team.id)}
              >
                <span className="name">
                  {entry.team.name}
                  <span className="badge">小队</span>
                </span>
                {entry.preview && (
                  <span className="preview">{entry.preview}</span>
                )}
              </button>
            </li>
          ))}
        </ul>

        <div className="section-label">Bot</div>
        <ul className="bot-list">
          {ws.roster?.bots.map((entry) => (
            <li key={entry.threadId}>
              <button
                type="button"
                className={
                  ws.contact.kind === "bot" && ws.contact.botId === entry.bot.id
                    ? "active"
                    : ""
                }
                onClick={() => ws.selectBot(entry.bot.id)}
              >
                <span className="name">{entry.bot.name}</span>
                <span className="engine">{entry.bot.engine}</span>
                {entry.preview && (
                  <span className="preview">{entry.preview}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div className="main shell">
        <header className="top">
          <div>
            <h1>{title}</h1>
            <p className="meta">
              {activeChannel?.name}
              {ws.contact.kind === "team" && " · 队长接单"}
              {" · "}
              <code>{chat.threadId}</code>
            </p>
            {ws.activeBot && (
              <span className={`pill ${ws.activeBot.engine}`}>
                {ws.contact.kind === "team"
                  ? `队长 · ${engineLabel(ws.activeBot.engine)}`
                  : engineLabel(ws.activeBot.engine)}
              </span>
            )}
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="secondary small"
              disabled={!chat.connected || chat.busy}
              onClick={() => void chat.clearSession()}
            >
              清空会话
            </button>
            <div
              className={`status ${chat.connected ? "ok" : "bad"}`}
              title={chat.version ? `Harness ${chat.version}` : "未连接"}
            >
              {chat.connected ? "已连接" : "未连接"}
            </div>
          </div>
        </header>

        {activeChannel && (
          <div className="detail-strip">
            <span>工作目录：{activeChannel.cwd ?? "—"}</span>
            {activeChannel.sharedPrompt && (
              <span className="prompt">{activeChannel.sharedPrompt}</span>
            )}
          </div>
        )}

        <main className="transcript">
          {chat.items.length === 0 && (
            <p className="empty">
              {ws.contact.kind === "team"
                ? "向队长发送任务（消息含「分派」可触发 mock 成员）。"
                : "本 thread 暂无消息，发送以开始。"}
            </p>
          )}
          {chat.items.map((m) => (
            <article
              key={m.id}
              className={`bubble ${m.role}${m.memberBotId ? " member" : ""}`}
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
              <p>{m.text}</p>
              {m.streaming && <span className="cursor">▍</span>}
            </article>
          ))}
        </main>

        {chat.pendingApproval && (
          <div className="approval">
            <p className="approval-title">
              需要审批 · {chat.pendingApproval.kind}
            </p>
            <code>{chat.pendingApproval.summary}</code>
            <div className="approval-actions">
              <button
                type="button"
                onClick={() => void chat.decideApproval("allow_once")}
              >
                允许一次
              </button>
              <button
                type="button"
                onClick={() => void chat.decideApproval("allow_dir")}
              >
                允许目录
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

        {(chat.error || ws.error) && (
          <div className="toast">{chat.error ?? ws.error}</div>
        )}

        <footer className="composer">
          <textarea
            rows={2}
            placeholder={
              ws.contact.kind === "team" ? "发给小队队长…" : "输入消息…"
            }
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
    </div>
  );
}