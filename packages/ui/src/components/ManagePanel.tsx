import type { BotMeta, ProbeResult, TeamMeta } from "@botmaestro/protocol";
import { engineLabel } from "../api.js";
import { engineStatusLabel, findEngineProbe } from "../util/engines.js";

type BotSectionProps = {
  bots: BotMeta[];
  engines: ProbeResult[];
  onCreateBot: () => void;
  onEditBot: (bot: BotMeta) => void;
  onDeleteBot: (bot: BotMeta) => void;
};

type TeamSectionProps = {
  bots: BotMeta[];
  teams: TeamMeta[];
  onCreateTeam: () => void;
  onEditTeam: (team: TeamMeta) => void;
  onDeleteTeam: (team: TeamMeta) => void;
};

/** 「Bot 管理」区块（设置弹窗左菜单入口）：列表 + 新建/编辑/删除。 */
export function BotManageSection({
  bots,
  engines,
  onCreateBot,
  onEditBot,
  onDeleteBot,
}: BotSectionProps) {
  return (
    <section className="settings-section" aria-labelledby="settings-bots">
      <div className="settings-section-head">
        <h3 id="settings-bots">Bot 管理</h3>
      </div>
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
  );
}

/** 「小队管理」区块（设置弹窗左菜单入口）：列表 + 新建/编辑/删除。 */
export function TeamManageSection({
  bots,
  teams,
  onCreateTeam,
  onEditTeam,
  onDeleteTeam,
}: TeamSectionProps) {
  return (
    <section className="settings-section" aria-labelledby="settings-teams">
      <div className="settings-section-head">
        <h3 id="settings-teams">小队管理</h3>
      </div>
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
  );
}

/** 「引擎状态」区块（并入设置弹窗「引擎密钥」页）。 */
export function EngineStatusSection({
  engines,
  onRefreshEngines,
}: {
  engines: ProbeResult[];
  onRefreshEngines: () => void;
}) {
  return (
    <section className="settings-section" aria-labelledby="settings-engine-status">
      <div className="settings-section-head">
        <h3 id="settings-engine-status">引擎状态</h3>
        <button type="button" className="linkish" onClick={onRefreshEngines}>
          刷新
        </button>
      </div>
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
    </section>
  );
}
