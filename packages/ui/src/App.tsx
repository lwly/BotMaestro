import { useState } from "react";
import { engineLabel } from "./api.js";
import { BotModal } from "./components/BotModal.js";
import { ChannelModal } from "./components/ChannelModal.js";
import { DetailPanel } from "./components/DetailPanel.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { TeamModal } from "./components/TeamModal.js";
import { useHarnessChat } from "./hooks/useHarnessChat.js";
import { useWorkspace } from "./hooks/useWorkspace.js";
import {
  engineStatusLabel,
  findEngineProbe,
} from "./util/engines.js";

export function App() {
  const ws = useWorkspace();
  const chat = useHarnessChat(ws.channelId, ws.contact);
  const activeChannel = ws.channels.find((c) => c.id === ws.channelId);
  const [channelModal, setChannelModal] = useState<"create" | "edit" | null>(
    null,
  );
  const [botModal, setBotModal] = useState(false);
  const [teamModal, setTeamModal] = useState(false);
  const [settingsModal, setSettingsModal] = useState(false);

  const title =
    ws.contact.kind === "team"
      ? (ws.activeTeam?.name ?? "小队")
      : (ws.activeBot?.name ?? "Bot");

  const engineProbe = findEngineProbe(ws.engines, ws.activeBot?.engine);
  const engineUnavailable = engineProbe ? !engineProbe.installed : false;
  const emptyRoster =
    (ws.roster?.bots.length ?? 0) === 0 && (ws.roster?.teams.length ?? 0) === 0;

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-head">
          <strong>BotMaestro</strong>
          <span className={`dot ${ws.connected ? "on" : ""}`} title={ws.version} />
        </div>

        <div className="section-label row">
          <span>频道</span>
          <button
            type="button"
            className="linkish"
            onClick={() => setChannelModal("create")}
          >
            +
          </button>
        </div>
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
        <div className="channel-toolbar">
          <span>{activeChannel?.name ?? "—"} 频道</span>
          <button
            type="button"
            className="secondary small"
            onClick={() => setChannelModal("edit")}
            disabled={!activeChannel}
          >
            管理频道
          </button>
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
          {(ws.roster?.teams.length ?? 0) === 0 && (
            <li className="empty-hint">本频道暂无小队</li>
          )}
        </ul>

        <div className="section-label">Bot</div>
        <ul className="bot-list">
          {ws.roster?.bots.map((entry) => {
            const probe = findEngineProbe(ws.engines, entry.bot.engine);
            const bad = probe ? !probe.installed : false;
            return (
              <li key={entry.threadId}>
                <button
                  type="button"
                  className={
                    ws.contact.kind === "bot" &&
                    ws.contact.botId === entry.bot.id
                      ? "active"
                      : ""
                  }
                  onClick={() => ws.selectBot(entry.bot.id)}
                >
                  <span className="name">{entry.bot.name}</span>
                  <span className={`engine ${bad ? "bad" : ""}`}>
                    {entry.bot.engine}
                    {bad ? " · 不可用" : ""}
                  </span>
                  {entry.preview && (
                    <span className="preview">{entry.preview}</span>
                  )}
                </button>
              </li>
            );
          })}
          {(ws.roster?.bots.length ?? 0) === 0 && (
            <li className="empty-hint">本频道暂无 Bot</li>
          )}
        </ul>

        <footer className="sidebar-footer">
          <button
            type="button"
            className="secondary"
            onClick={() => setSettingsModal(true)}
            disabled={!ws.connected}
          >
            设置
          </button>
          <button
            type="button"
            onClick={() => setTeamModal(true)}
            disabled={!ws.connected || ws.allBots.length === 0}
          >
            新建小队
          </button>
          <button
            type="button"
            onClick={() => setBotModal(true)}
            disabled={!ws.connected}
          >
            新建 Bot
          </button>
        </footer>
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
              <span
                className={`pill ${ws.activeBot.engine}${engineUnavailable ? " unavailable" : ""}`}
                title={
                  engineUnavailable
                    ? engineProbe?.detail ?? "引擎不可用"
                    : engineStatusLabel(engineProbe)
                }
              >
                {ws.contact.kind === "team"
                  ? `队长 · ${engineLabel(ws.activeBot.engine)}`
                  : engineLabel(ws.activeBot.engine)}
                {engineUnavailable ? " · 不可用" : ""}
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
            {engineUnavailable && (
              <span className="warn-strip">
                当前引擎不可用，发送将触发 engine.unavailable
              </span>
            )}
          </div>
        )}

        <main className="transcript">
          {emptyRoster && (
            <p className="empty">
              本频道暂无小队或 Bot，点「管理频道」或「新建 Bot / 小队」添加。
            </p>
          )}
          {!emptyRoster && chat.items.length === 0 && (
            <p className="empty">
              {ws.contact.kind === "team"
                ? "发给本小队的任务由队长接收，并在本频道独立保存。"
                : "在本频道与此 Bot 的对话将单独保存。"}
            </p>
          )}
          {chat.items.map((m) => (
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
            disabled={!chat.connected || chat.busy || emptyRoster}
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
            disabled={
              !chat.connected || chat.busy || !chat.draft.trim() || emptyRoster
            }
            onClick={() => void chat.submit()}
          >
            {chat.busy ? "生成中…" : "发送"}
          </button>
        </footer>
      </div>

      <DetailPanel
        channel={activeChannel}
        contactKind={ws.contact.kind}
        bot={ws.activeBot}
        team={ws.activeTeam}
        engines={ws.engines}
        onRefreshEngines={() => void ws.refreshEngines()}
        onManageChannel={() => setChannelModal("edit")}
      />

      <ChannelModal
        open={channelModal !== null}
        mode={channelModal === "create" ? "create" : "edit"}
        channel={activeChannel ?? null}
        allBots={ws.allBots}
        allTeams={ws.allTeams}
        onClose={() => setChannelModal(null)}
        onSave={async (draft) => {
          await ws.saveChannel(
            draft,
            channelModal === "edit" ? ws.channelId : null,
          );
        }}
      />
      <BotModal
        open={botModal}
        engines={ws.engines}
        onClose={() => setBotModal(false)}
        onSave={async (draft) => {
          await ws.saveBot(draft);
        }}
      />
      <TeamModal
        open={teamModal}
        bots={ws.allBots}
        onClose={() => setTeamModal(false)}
        onSave={async (draft) => {
          await ws.saveTeam(draft);
        }}
      />
      <SettingsModal
        open={settingsModal}
        onClose={() => setSettingsModal(false)}
      />
    </div>
  );
}
