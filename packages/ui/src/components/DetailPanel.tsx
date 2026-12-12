import { Icon } from "./Icon.js";
import type {
  BotMeta,
  ProbeResult,
  SessionSummary,
  TeamMeta,
} from "@botmaestro/protocol";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { engineLabel } from "../api.js";
import {
  engineStatusLabel,
  findEngineProbe,
} from "../util/engines.js";
import { canPickDirectory, pickDirectory } from "../util/desktop.js";

type Props = {
  /** 当前项目；无项目（如全部被删）为 null。 */
  project: {
    id: string;
    name: string;
    sharedPrompt?: string;
    cwd?: string;
  } | null;
  /** 当前选中会话（含内联 target）；未选中为 null。 */
  summary: SessionSummary | null;
  /** 会话对象为小队时，队长的 Bot 资料（用于展示引擎）。 */
  captainBot: BotMeta | undefined;
  engines: ProbeResult[];
  onRefreshEngines: () => void;
  onEditProject: () => void;
  onDeleteProject?: () => void;
  onRenameSession?: (name: string) => Promise<unknown>;
  /** 置顶/取消置顶（按当前状态切换）。 */
  onTogglePin?: () => Promise<unknown>;
  /** 归档/取消归档（按当前状态切换）。 */
  onToggleArchive?: () => Promise<unknown>;
  /** 保存会话设置（cwd 留空传 ""，由调用方转为 null 清除）。 */
  onSaveSessionSettings?: (settings: {
    cwd: string;
    extraPrompt: string;
  }) => Promise<unknown>;
  onDeleteSession?: () => void;
  onEditBot?: () => void;
  onDeleteBot?: () => void;
  onEditTeam?: () => void;
  onDeleteTeam?: () => void;
  /** 纯 UI：面板折叠时整块不渲染（不触碰任何业务数据）。 */
  collapsed?: boolean;
  /** 纯 UI：三栏拖拽调宽的内联宽度。 */
  style?: React.CSSProperties;
};

/**
 * 右栏折叠分区（V7 .sp-sec）：折叠头 chev 旋转；无数据分区不渲染由调用处控制。
 */
function SpSec({
  title,
  trailing,
  children,
}: {
  title: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="sp-sec">
      <div className="sp-sec-head">
        <button
          type="button"
          className="sp-sec-h"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className={`chev${open ? " open" : ""}`} aria-hidden="true">
            <Icon name="chevron" size={12} />
          </span>
          {title}
        </button>
        {trailing}
      </div>
      {open && <div className="sp-sec-body">{children}</div>}
    </section>
  );
}

/** 右侧详情条（V7 分区骨架）：项目 / 会话 / 小队或 Bot / 引擎状态，无数据分区隐藏。 */
export function DetailPanel({
  project,
  summary,
  captainBot,
  engines,
  onRefreshEngines,
  onEditProject,
  onDeleteProject,
  onRenameSession,
  onTogglePin,
  onToggleArchive,
  onSaveSessionSettings,
  onDeleteSession,
  onEditBot,
  onDeleteBot,
  onEditTeam,
  onDeleteTeam,
  collapsed = false,
  style,
}: Props) {
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [cwdValue, setCwdValue] = useState("");
  const [extraPromptValue, setExtraPromptValue] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const target = summary?.target;
  const isTeam = summary?.session.targetType === "team";
  const bot = isTeam ? captainBot : (target as BotMeta | undefined);
  const probe = findEngineProbe(engines, bot?.engine);
  const unavailable = probe ? !probe.installed : false;

  // 切换会话时退出重命名态并重置会话设置表单
  useEffect(() => {
    setRenaming(false);
    setRenameBusy(false);
    setCwdValue(summary?.session.cwd ?? "");
    setExtraPromptValue(summary?.session.extraPrompt ?? "");
    setSettingsBusy(false);
    setSettingsOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary?.session.id]);

  const settingsDirty =
    cwdValue !== (summary?.session.cwd ?? "") ||
    extraPromptValue !== (summary?.session.extraPrompt ?? "");

  const startRename = () => {
    if (!summary) return;
    setRenameValue(summary.session.name);
    setRenaming(true);
  };

  const submitRename = () => {
    if (!summary || !onRenameSession || !renameValue.trim() || renameBusy) return;
    setRenameBusy(true);
    void onRenameSession(renameValue.trim())
      .then(() => setRenaming(false))
      .catch(() => undefined)
      .finally(() => setRenameBusy(false));
  };

  const submitSettings = () => {
    if (!onSaveSessionSettings || !settingsDirty || settingsBusy) return;
    setSettingsBusy(true);
    void onSaveSessionSettings({ cwd: cwdValue, extraPrompt: extraPromptValue })
      .catch(() => undefined)
      .finally(() => setSettingsBusy(false));
  };

  if (collapsed) return null;

  return (
    <aside className="detail" style={style}>
      {project && (
        <SpSec title="项目">
          <p className="detail-value">{project.name}</p>
          <p className="detail-muted" title={project.cwd ?? undefined}>
            工作目录：{project.cwd ?? "—"}
          </p>
          <div className="detail-actions">
            <button
              type="button"
              className="secondary small block"
              onClick={onEditProject}
            >
              编辑项目…
            </button>
            {onDeleteProject && (
              <button
                type="button"
                className="danger small block"
                title="删除前会二次确认影响范围，不可恢复"
                onClick={onDeleteProject}
              >
                删除项目…
              </button>
            )}
          </div>
        </SpSec>
      )}

      {summary && (
        <SpSec title="会话">
          {renaming ? (
            <div className="rename-row">
              <input
                value={renameValue}
                autoFocus
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitRename();
                  }
                  if (e.key === "Escape") setRenaming(false);
                }}
              />
              <button
                type="button"
                className="small"
                disabled={renameBusy || !renameValue.trim()}
                onClick={submitRename}
              >
                {renameBusy ? "保存中…" : "保存"}
              </button>
              <button
                type="button"
                className="secondary small"
                onClick={() => setRenaming(false)}
              >
                取消
              </button>
            </div>
          ) : (
            <p className="detail-value">{summary.session.name}</p>
          )}
          <p className="detail-muted">
            <code title={summary.session.id}>{summary.session.id.slice(0, 8)}…</code>
            {summary.session.pinned ? " · 已置顶" : ""}
            {summary.session.archived ? " · 已归档" : ""}
          </p>
          <div className="detail-actions">
            {!renaming && onRenameSession && (
              <button
                type="button"
                className="secondary small block"
                onClick={startRename}
              >
                重命名…
              </button>
            )}
            {onTogglePin && (
              <button
                type="button"
                className="secondary small block"
                onClick={() => void onTogglePin().catch(() => undefined)}
              >
                {summary.session.pinned ? "取消置顶" : "置顶"}
              </button>
            )}
            {onToggleArchive && (
              <button
                type="button"
                className="secondary small block"
                onClick={() => void onToggleArchive().catch(() => undefined)}
              >
                {summary.session.archived ? "取消归档" : "归档"}
              </button>
            )}
            {onDeleteSession && (
              <button
                type="button"
                className="danger small block"
                title="删除前会二次确认，聊天记录不可恢复"
                onClick={onDeleteSession}
              >
                删除会话…
              </button>
            )}
          </div>
          {onSaveSessionSettings && (
            <>
              <button
                type="button"
                className="linkish settings-toggle"
                onClick={() => setSettingsOpen((v) => !v)}
              >
                会话设置{settingsOpen ? " ▾" : " ▸"}
                {settingsDirty ? " ·" : ""}
              </button>
              {settingsOpen && (
                <div className="session-settings">
                  <label className="field-label" htmlFor="session-cwd-input">
                    工作目录（会话级）
                  </label>
                  {canPickDirectory() ? (
                    <div className="input-with-btn">
                      <input
                        id="session-cwd-input"
                        value={cwdValue}
                        placeholder="留空则使用项目设置"
                        spellCheck={false}
                        onChange={(e) => setCwdValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            submitSettings();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="secondary small"
                        onClick={() => {
                          void pickDirectory().then((dir) => {
                            if (dir) setCwdValue(dir);
                          });
                        }}
                      >
                        浏览…
                      </button>
                    </div>
                  ) : (
                    <input
                      id="session-cwd-input"
                      value={cwdValue}
                      placeholder="留空则使用项目设置"
                      spellCheck={false}
                      onChange={(e) => setCwdValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          submitSettings();
                        }
                      }}
                    />
                  )}
                  <label className="field-label" htmlFor="session-extra-prompt">
                    附加指令
                  </label>
                  <textarea
                    id="session-extra-prompt"
                    rows={3}
                    value={extraPromptValue}
                    placeholder="留空则不追加；会追加在 Bot 与项目指令之后"
                    onChange={(e) => setExtraPromptValue(e.target.value)}
                  />
                  <button
                    type="button"
                    className="secondary small"
                    disabled={!settingsDirty || settingsBusy}
                    onClick={submitSettings}
                  >
                    {settingsBusy ? "保存中…" : "保存会话设置"}
                  </button>
                </div>
              )}
            </>
          )}
        </SpSec>
      )}

      {(isTeam ? target : bot) && (
        <SpSec title={isTeam ? "小队" : "Bot"}>
          {isTeam && target ? (
            <>
              <p className="detail-value">{(target as TeamMeta).name}</p>
              <p className="detail-muted">
                队长{" "}
                <code title={(target as TeamMeta).captainBotId}>
                  {(target as TeamMeta).captainBotId.slice(0, 8)}…
                </code>{" "}
                · {(target as TeamMeta).memberBotIds.length} 名成员
              </p>
              <div className="detail-actions">
                {onEditTeam && (
                  <button
                    type="button"
                    className="secondary small block"
                    onClick={onEditTeam}
                  >
                    编辑小队…
                  </button>
                )}
                {onDeleteTeam && (
                  <button
                    type="button"
                    className="danger small block"
                    title="级联删除引用该小队的会话，二次确认后执行"
                    onClick={onDeleteTeam}
                  >
                    删除小队…
                  </button>
                )}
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
                {onEditBot && (
                  <button
                    type="button"
                    className="secondary small block"
                    onClick={onEditBot}
                  >
                    编辑 Bot…
                  </button>
                )}
                {onDeleteBot && (
                  <button
                    type="button"
                    className="danger small block"
                    title="级联删除引用该 Bot 的会话，二次确认后执行"
                    onClick={onDeleteBot}
                  >
                    删除 Bot…
                  </button>
                )}
              </div>
            </>
          ) : null}
        </SpSec>
      )}

      <SpSec
        title="引擎状态"
        trailing={
          <button type="button" className="linkish" onClick={onRefreshEngines}>
            刷新
          </button>
        }
      >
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
            当前对象引擎不可用：发送后会收到 engine.unavailable。
          </p>
        )}
      </SpSec>
    </aside>
  );
}
