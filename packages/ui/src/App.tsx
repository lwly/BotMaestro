import { useEffect, useMemo, useRef, useState } from "react";
import type { BotMeta, TeamMeta } from "@botmaestro/protocol";
import { engineLabel } from "./api.js";
import { ApprovalCard } from "./components/ApprovalCard.js";
import { BotModal } from "./components/BotModal.js";
import { ChannelModal } from "./components/ChannelModal.js";
import { ConfirmDialog } from "./components/ConfirmDialog.js";
import { DetailPanel } from "./components/DetailPanel.js";
import { Markdown } from "./components/Markdown.js";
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
  const [botModal, setBotModal] = useState<
    { mode: "create" } | { mode: "edit"; bot: BotMeta } | null
  >(null);
  const [teamModal, setTeamModal] = useState<
    { mode: "create" } | { mode: "edit"; team: TeamMeta } | null
  >(null);
  const [confirmDelete, setConfirmDelete] = useState<
    { kind: "bot"; bot: BotMeta } | { kind: "team"; team: TeamMeta } | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const [settingsModal, setSettingsModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const transcriptRef = useRef<HTMLElement>(null);

  // 消息变化时自动滚到底部（内容在流式增长时持续跟随）
  const lastItem = chat.items[chat.items.length - 1];
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [chat.items.length, lastItem?.text]);

  // 小队弹窗的 Bot 选项与侧栏列表一致：只列出当前频道的 Bot；
  // 编辑时若队长/已选成员不在本频道，补充进选项避免下拉框 value 匹配不上。
  const teamModalBots = useMemo(() => {
    const channelBots = ws.roster?.bots.map((entry) => entry.bot) ?? [];
    if (teamModal?.mode !== "edit") return channelBots;
    const team = teamModal.team;
    const extra = ws.allBots.filter(
      (b) =>
        (b.id === team.captainBotId || team.memberBotIds.includes(b.id)) &&
        !channelBots.some((c) => c.id === b.id),
    );
    return [...channelBots, ...extra];
  }, [ws.roster, ws.allBots, teamModal]);

  const title =
    ws.contact?.kind === "team"
      ? (ws.activeTeam?.name ?? "小队")
      : (ws.activeBot?.name ?? (ws.contact ? "Bot" : "本频道暂无会话"));

  const engineProbe = findEngineProbe(ws.engines, ws.activeBot?.engine);
  const engineUnavailable = engineProbe ? !engineProbe.installed : false;
  const emptyRoster =
    (ws.roster?.bots.length ?? 0) === 0 && (ws.roster?.teams.length ?? 0) === 0;
  const harnessConnected = ws.connected && chat.connected;
  const toastMessage = chat.error ?? ws.error;

  // 错误提示自动消失
  useEffect(() => {
    if (!toastMessage) return undefined;
    const timer = window.setTimeout(() => {
      chat.setError(null);
      ws.setError(null);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [toastMessage, chat, ws]);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-head">
          <strong>BotMaestro</strong>
          <span
            className={`dot ${harnessConnected ? "on" : ""}`}
            title={harnessConnected ? ws.version || chat.version : "未连接"}
          />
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
                  ws.contact?.kind === "team" &&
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
                    ws.contact?.kind === "bot" &&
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
            disabled={!harnessConnected}
          >
            设置
          </button>
          <button
            type="button"
            onClick={() => setTeamModal({ mode: "create" })}
            disabled={!harnessConnected || ws.allBots.length === 0}
          >
            新建小队
          </button>
          <button
            type="button"
            onClick={() => setBotModal({ mode: "create" })}
            disabled={!harnessConnected}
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
              {ws.contact?.kind === "team" && " · 队长接单"}
              {chat.threadId && (
                <>
                  {" · "}
                  <code>{chat.threadId}</code>
                </>
              )}
            </p>
            {ws.activeBot && (
              <span
                className={`pill engine-${ws.activeBot.engine}${engineUnavailable ? " unavailable" : ""}`}
                title={
                  engineUnavailable
                    ? engineProbe?.detail ?? "引擎不可用"
                    : engineStatusLabel(engineProbe)
                }
              >
                {ws.contact?.kind === "team"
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
              className={`status ${harnessConnected ? "ok" : "bad"}`}
              title={
                harnessConnected
                  ? `Harness ${chat.version || ws.version}`
                  : "未连接"
              }
              role="status"
              aria-live="polite"
            >
              {harnessConnected ? "已连接" : "未连接"}
            </div>
          </div>
        </header>

        {!harnessConnected && (
          <div className="disconnect-banner" role="alert">
            <span className="banner-text">
              与 Harness 的连接已断开，正在自动重连…（请确认本机服务已启动）
            </span>
            <button
              type="button"
              className="secondary small"
              onClick={() => window.location.reload()}
            >
              重新加载页面
            </button>
          </div>
        )}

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

        <main className="transcript" ref={transcriptRef}>
          {emptyRoster && (
            <p className="empty">
              本频道暂无小队或 Bot，点「管理频道」或「新建 Bot / 小队」添加。
            </p>
          )}
          {!emptyRoster && chat.items.length === 0 && (
            <p className="empty">
              {ws.contact?.kind === "team"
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
              {m.text &&
                (m.role === "assistant" ? (
                  <Markdown text={m.text} />
                ) : (
                  <p>{m.text}</p>
                ))}
              {m.streaming && <span className="typing-caret">▍</span>}
            </article>
          ))}
        </main>

        {chat.pendingApproval && (
          <ApprovalCard
            pending={chat.pendingApproval}
            onDecide={(decision) => void chat.decideApproval(decision)}
          />
        )}

        {(chat.error || ws.error) && (
          <div className="toast" role="alert">
            <span className="toast-text">{chat.error ?? ws.error}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="关闭提示"
              onClick={() => {
                chat.setError(null);
                ws.setError(null);
              }}
            >
              ✕
            </button>
          </div>
        )}

        <footer className="composer">
          {chat.pendingImages.length > 0 && (
            <div className="composer-images">
              {chat.pendingImages.map((img, i) => (
                <div key={`${i}-${img.base64.slice(0, 16)}`} className="composer-thumb">
                  <img src={`data:${img.mime};base64,${img.base64}`} alt={`附件 ${i + 1}`} />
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
            </div>
          )}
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
          <button
            type="button"
            className="secondary attach-btn"
            title="添加图片"
            aria-label="添加图片"
            disabled={!chat.connected || chat.busy || emptyRoster}
            onClick={() => fileInputRef.current?.click()}
          >
            📷
          </button>
          <textarea
            rows={2}
            placeholder={
              ws.contact?.kind === "team"
                ? "发给小队队长…（可粘贴/拖入图片）"
                : "输入消息…（可粘贴/拖入图片）"
            }
            value={chat.draft}
            disabled={!chat.connected || chat.busy || emptyRoster}
            onChange={(e) => chat.setDraft(e.target.value)}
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
              !chat.connected ||
              chat.busy ||
              emptyRoster ||
              (!chat.draft.trim() && chat.pendingImages.length === 0)
            }
            onClick={() => void chat.submit()}
          >
            {chat.busy ? "生成中…" : "发送"}
          </button>
        </footer>
      </div>

      <DetailPanel
        channel={activeChannel}
        contactKind={ws.contact?.kind ?? "bot"}
        bot={ws.activeBot}
        team={ws.activeTeam}
        engines={ws.engines}
        onRefreshEngines={() => void ws.refreshEngines()}
        onManageChannel={() => setChannelModal("edit")}
        onEditTeam={
          ws.contact?.kind === "team" && ws.activeTeam
            ? () => setTeamModal({ mode: "edit", team: ws.activeTeam! })
            : undefined
        }
        onDeleteTeam={
          ws.contact?.kind === "team" && ws.activeTeam
            ? () => setConfirmDelete({ kind: "team", team: ws.activeTeam! })
            : undefined
        }
        onEditBot={
          ws.contact?.kind === "bot" && ws.activeBot
            ? () => setBotModal({ mode: "edit", bot: ws.activeBot! })
            : undefined
        }
        onDeleteBot={
          ws.contact?.kind === "bot" && ws.activeBot
            ? () => setConfirmDelete({ kind: "bot", bot: ws.activeBot! })
            : undefined
        }
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        title={
          confirmDelete?.kind === "team" ? "删除小队" : "删除 Bot"
        }
        message={
          confirmDelete?.kind === "team"
            ? `确定删除小队「${confirmDelete.team.name}」？\n将从所有频道移除并删除该小队（小队内 Bot 不受影响）。`
            : `确定删除 Bot「${confirmDelete?.bot.name ?? ""}」？\n将从所有频道移除并删除该 Bot（被小队引用时无法删除）。`
        }
        confirmLabel="删除"
        busy={deleting}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (!confirmDelete) return;
          setDeleting(true);
          const done = () => {
            setDeleting(false);
            setConfirmDelete(null);
          };
          if (confirmDelete.kind === "bot") {
            void ws
              .deleteBot(confirmDelete.bot.id)
              .then(done)
              .catch(() => setDeleting(false));
          } else {
            void ws
              .deleteTeam(confirmDelete.team.id)
              .then(done)
              .catch(() => setDeleting(false));
          }
        }}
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
        open={botModal !== null}
        engines={ws.engines}
        bot={botModal?.mode === "edit" ? botModal.bot : null}
        onClose={() => setBotModal(null)}
        onSave={async (draft) => {
          if (botModal?.mode === "edit") {
            await ws.updateBot(botModal.bot.id, draft);
          } else {
            await ws.saveBot(draft);
          }
        }}
      />
      <TeamModal
        open={teamModal !== null}
        bots={teamModalBots}
        team={teamModal?.mode === "edit" ? teamModal.team : null}
        onClose={() => setTeamModal(null)}
        onSave={async (draft) => {
          if (teamModal?.mode === "edit") {
            await ws.updateTeam(teamModal.team.id, draft);
          } else {
            await ws.saveTeam(draft);
          }
        }}
      />
      <SettingsModal
        open={settingsModal}
        onClose={() => setSettingsModal(false)}
      />
    </div>
  );
}
