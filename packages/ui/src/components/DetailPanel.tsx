import type {
  BotMeta,
  Channel,
  ProbeResult,
  TeamMeta,
} from "@botmaestro/protocol";
import { engineLabel } from "../api.js";
import {
  engineStatusLabel,
  findEngineProbe,
} from "../util/engines.js";

type Props = {
  channel: Channel | undefined;
  contactKind: "bot" | "team";
  bot: BotMeta | undefined;
  team: TeamMeta | undefined;
  engines: ProbeResult[];
  onRefreshEngines: () => void;
  onManageChannel: () => void;
  onEditBot?: () => void;
  onDeleteBot?: () => void;
  onEditTeam?: () => void;
  onDeleteTeam?: () => void;
};

export function DetailPanel({
  channel,
  contactKind,
  bot,
  team,
  engines,
  onRefreshEngines,
  onManageChannel,
  onEditBot,
  onDeleteBot,
  onEditTeam,
  onDeleteTeam,
}: Props) {
  const probe = findEngineProbe(engines, bot?.engine);
  const unavailable = probe ? !probe.installed : false;

  return (
    <aside className="detail">
      <div className="detail-section">
        <div className="detail-label">频道</div>
        <p className="detail-value">{channel?.name ?? "—"}</p>
        <p className="detail-muted">
          工作目录：{channel?.cwd ?? "—"}
        </p>
        {channel?.sharedPrompt && (
          <p className="detail-prompt">{channel.sharedPrompt}</p>
        )}
        <button
          type="button"
          className="secondary small block"
          onClick={onManageChannel}
        >
          管理频道…
        </button>
      </div>

      <div className="detail-section">
        <div className="detail-label">
          {contactKind === "team" ? "小队" : "Bot"}
        </div>
        {contactKind === "team" && team ? (
          <>
            <p className="detail-value">{team.name}</p>
            <p className="detail-muted">
              队长 {team.captainBotId} · {team.memberBotIds.length} 名成员
            </p>
            <div className="detail-actions">
              <button
                type="button"
                className="secondary small block"
                onClick={onEditTeam}
              >
                编辑…
              </button>
              <button
                type="button"
                className="danger small block"
                onClick={onDeleteTeam}
              >
                删除…
              </button>
            </div>
          </>
        ) : bot ? (
          <>
            <p className="detail-value">{bot.name}</p>
            <p className="detail-muted">
              {engineLabel(bot.engine)}
              {bot.model ? ` · ${bot.model}` : ""}
            </p>
            {bot.prompt && <p className="detail-prompt">{bot.prompt}</p>}
            <div className="detail-actions">
              <button
                type="button"
                className="secondary small block"
                onClick={onEditBot}
              >
                编辑…
              </button>
              <button
                type="button"
                className="danger small block"
                onClick={onDeleteBot}
              >
                删除…
              </button>
            </div>
          </>
        ) : (
          <p className="detail-muted">本频道暂无选中联系人</p>
        )}
      </div>

      <div className="detail-section">
        <div className="detail-label row">
          <span>引擎状态</span>
          <button
            type="button"
            className="linkish"
            onClick={onRefreshEngines}
          >
            刷新
          </button>
        </div>
        <ul className="engine-status-list">
          {engines.map((e) => (
            <li key={e.engine} className={e.installed ? "ok" : "bad"}>
              <strong>{engineLabel(e.engine)}</strong>
              <span>{engineStatusLabel(e)}</span>
            </li>
          ))}
          {engines.length === 0 && (
            <li className="bad">
              <strong>未探测</strong>
              <span>Harness 未返回引擎状态</span>
            </li>
          )}
        </ul>
        {unavailable && bot && (
          <p className="field-warn">
            当前联系人引擎不可用：发送后会收到 engine.unavailable。
          </p>
        )}
      </div>
    </aside>
  );
}
