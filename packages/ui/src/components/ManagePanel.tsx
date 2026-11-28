import type { BotMeta, ProbeResult, TeamMeta } from "@botmaestro/protocol";
import { useEffect, useState } from "react";
import { engineLabel } from "../api.js";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import {
  engineStatusLabel,
  findEngineProbe,
} from "../util/engines.js";

type Props = {
  open: boolean;
  bots: BotMeta[];
  teams: TeamMeta[];
  engines: ProbeResult[];
  onRefreshEngines: () => void;
  onClose: () => void;
  onCreateBot: () => void;
  onEditBot: (bot: BotMeta) => void;
  onDeleteBot: (bot: BotMeta) => void;
  onCreateTeam: () => void;
  onEditTeam: (team: TeamMeta) => void;
  onDeleteTeam: (team: TeamMeta) => void;
};

/** 左下角「管理」入口：Tab「Bot 管理」「小队管理」，列表 + 新建/编辑/删除。 */
export function ManagePanel({
  open,
  bots,
  teams,
  engines,
  onRefreshEngines,
  onClose,
  onCreateBot,
  onEditBot,
  onDeleteBot,
  onCreateTeam,
  onEditTeam,
  onDeleteTeam,
}: Props) {
  const [tab, setTab] = useState<"bot" | "team">("bot");

  useEffect(() => {
    if (!open) return;
    setTab("bot");
  }, [open]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel manage-panel">
        <header className="modal-header">
          <h2>管理</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="manage-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "bot"}
            className={tab === "bot" ? "active" : ""}
            onClick={() => setTab("bot")}
          >
            Bot 管理
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "team"}
            className={tab === "team" ? "active" : ""}
            onClick={() => setTab("team")}
          >
            小队管理
          </button>
        </div>

        {tab === "bot" ? (
          <section className="manage-section">
            <div className="manage-toolbar">
              <span className="hint">Bot 为全局资源，任意项目均可对其新建会话。</span>
              <button type="button" onClick={onCreateBot}>
                新建 Bot
              </button>
            </div>
            <ul className="manage-list">
              {bots.map((b) => {
                const probe = findEngineProbe(engines, b.engine);
                const bad = probe ? !probe.installed : false;
                return (
                  <li key={b.id}>
                    <div className="manage-item-main">
                      <span className="name">{b.name}</span>
                      <span className={`sub${bad ? " bad" : ""}`}>
                        {engineLabel(b.engine)}
                        {b.model ? ` · ${b.model}` : ""}
                        {probe ? ` · ${engineStatusLabel(probe)}` : ""}
                      </span>
                      {b.prompt && <span className="preview">{b.prompt}</span>}
                    </div>
                    <div className="manage-item-actions">
                      <button
                        type="button"
                        className="secondary small"
                        onClick={() => onEditBot(b)}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        className="danger small"
                        onClick={() => onDeleteBot(b)}
                      >
                        删除
                      </button>
                    </div>
                  </li>
                );
              })}
              {bots.length === 0 && (
                <li className="empty-hint">暂无 Bot，点「新建 Bot」创建。</li>
              )}
            </ul>
          </section>
        ) : (
          <section className="manage-section">
            <div className="manage-toolbar">
              <span className="hint">发给小队的任务由队长接收并协调成员。</span>
              <button type="button" onClick={onCreateTeam} disabled={bots.length < 1}>
                新建小队
              </button>
            </div>
            <ul className="manage-list">
              {teams.map((t) => (
                <li key={t.id}>
                  <div className="manage-item-main">
                    <span className="name">{t.name}</span>
                    <span className="sub">
                      队长 {bots.find((b) => b.id === t.captainBotId)?.name ?? t.captainBotId}
                      {" · "}
                      {t.memberBotIds.length} 名成员
                    </span>
                  </div>
                  <div className="manage-item-actions">
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => onEditTeam(t)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="danger small"
                      onClick={() => onDeleteTeam(t)}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
              {teams.length === 0 && (
                <li className="empty-hint">暂无小队，点「新建小队」创建。</li>
              )}
            </ul>
          </section>
        )}

        <footer className="manage-footer">
          <span className="detail-label row">
            <span>引擎状态</span>
            <button type="button" className="linkish" onClick={onRefreshEngines}>
              刷新
            </button>
          </span>
          <ul className="engine-status-list">
            {engines.map((e) => (
              <li
                key={e.engine}
                className={e.installed ? "ok" : "bad"}
                title={e.detail ?? undefined}
              >
                <strong>{engineLabel(e.engine)}</strong>
                <span>{engineStatusLabel(e)}</span>
                {!e.installed && e.detail && (
                  <span className="engine-hint">{e.detail}</span>
                )}
              </li>
            ))}
          </ul>
        </footer>
      </div>
    </div>
  );
}
