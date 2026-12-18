import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BotMeta,
  Project,
  SessionMeta,
  TeamMeta,
} from "@botmaestro/protocol";
import {
  engineLabel,
  fetchProjectSessions,
  fetchTargetImpact,
} from "./api.js";
import { APPROVAL_MS, useHarnessChat } from "./hooks/useHarnessChat.js";
import { useDialogEscape as useDialogEscapeInApp } from "./hooks/useDialogEscape.js";
import { useWorkspace } from "./hooks/useWorkspace.js";
import { BotModal } from "./components/BotModal.js";
import { ComposerPanel } from "./components/ComposerPanel.js";
import { ConfirmDialog } from "./components/ConfirmDialog.js";
import { DetailPanel } from "./components/DetailPanel.js";
import { ProjectModal } from "./components/ProjectModal.js";
import { SessionCreateModal } from "./components/SessionCreateModal.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { Sidebar } from "./components/Sidebar.js";
import { TaskBoardModal } from "./components/TaskBoardModal.js";
import { TeamModal } from "./components/TeamModal.js";
import { Toast, type ToastAction, type ToastState } from "./components/Toast.js";
import { TranscriptView } from "./components/TranscriptView.js";
import { Icon } from "./components/Icon.js";
import {
  engineStatusLabel,
  findEngineProbe,
} from "./util/engines.js";

/** 删除二次确认的状态（含级联影响会话数，OQ-N9）。 */
type DeleteConfirm =
  | { kind: "bot"; bot: BotMeta; sessionCount: number }
  | { kind: "team"; team: TeamMeta; sessionCount: number }
  | { kind: "project"; project: Project; sessionCount: number }
  | { kind: "session"; session: SessionMeta }
  | null;

/** 主题偏好三态（V7 P0-2）：auto 跟随系统，light/dark 为手动锁定。 */
type ThemePref = "auto" | "light" | "dark";

export function App() {
  const ws = useWorkspace();
  const activeSummary = ws.activeSession;
  /** 发送；会话仍是默认名时，服务端会以首句摘要改名，发完立即刷新侧栏标题。 */
  const submitMessage = async () => {
    const untitled =
      activeSummary && activeSummary.session.name === activeSummary.target.name;
    await chat.submit();
    if (untitled) void ws.refreshSessions();
  };
  const activeSession = activeSummary?.session ?? null;
  const isTeamSession = activeSession?.targetType === "team";
  const chat = useHarnessChat(ws.activeSessionId, isTeamSession);

  const [projectModal, setProjectModal] = useState<"create" | "edit" | null>(
    null,
  );
  const [sessionCreateModal, setSessionCreateModal] = useState(false);
  const [botModal, setBotModal] = useState<
    { mode: "create" } | { mode: "edit"; bot: BotMeta } | null
  >(null);
  const [teamModal, setTeamModal] = useState<
    { mode: "create" } | { mode: "edit"; team: TeamMeta } | null
  >(null);
  const [confirmDelete, setConfirmDelete] = useState<DeleteConfirm>(null);
  const [deleting, setDeleting] = useState(false);
  const [settingsModal, setSettingsModal] = useState(false);
  const [taskBoardOpen, setTaskBoardOpen] = useState(false);
  const [migrationDismissed, setMigrationDismissed] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // 右栏默认策略（V7 P0-6）：localStorage 记忆优先；无记录时宽 ≥1280 默认展开，否则收起
  const [detailCollapsed, setDetailCollapsed] = useState(() => {
    const saved = window.localStorage.getItem("botmaestro.detail");
    if (saved === "0") return true;
    if (saved === "1") return false;
    return !window.matchMedia("(min-width: 1280px)").matches;
  });
  // 菜单重命名直达目标会话（V7 P1-4 renameTargetId 模式）
  const [renameTarget, setRenameTarget] = useState<SessionMeta | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  // 顶部上下文条（项目/对象/会话/目录 + 共享提示词）默认收起；localStorage 记忆用户选择
  const [ctxCollapsed, setCtxCollapsed] = useState(
    () => window.localStorage.getItem("botmaestro.ctxCollapsed") !== "0",
  );
  // 顶部「刷新连接」按钮：点击后短暂旋转再 reload（页面由 harness 实时 serve，
  // reload 即可拿到最新 token 注入的 index.html，替代手动 Cmd+R）
  const [refreshing, setRefreshing] = useState(false);
  const refreshConnection = useCallback(() => {
    if (refreshing) return;
    setRefreshing(true);
    // 留 400ms 让旋转动效可见，随后整页刷新（重连后 token 由 harness 重新注入）
    window.setTimeout(() => window.location.reload(), 400);
  }, [refreshing]);
  const [sidebarWidth, setSidebarWidth] = useState(268);
  const [detailWidth, setDetailWidth] = useState(284);
  // 主题三态（V7 P0-2）：localStorage `botmaestro.theme` ∈ auto/light/dark；
  // 旧版本仅写过 "light" → 迁移为锁定 light；缺省/未知值 → auto 跟随系统
  const [themePref, setThemePref] = useState<ThemePref>(() => {
    const value = window.localStorage.getItem("botmaestro.theme");
    return value === "light" || value === "dark" ? value : "auto";
  });
  const [systemLight, setSystemLight] = useState(
    () => window.matchMedia("(prefers-color-scheme: light)").matches,
  );
  const theme: "light" | "dark" =
    themePref === "auto" ? (systemLight ? "light" : "dark") : themePref;
  // 通用 toast（V7 .toast：错误提示 + 成功类提示 + 下一步动作按钮）
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((message: string, action?: ToastAction) => {
    setToast({ id: Date.now(), message, action });
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  // 主题生效：写到 <html data-theme>，样式层据此切换变量
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // auto 态跟随系统（prefers-color-scheme change 实时切换）
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent) => setSystemLight(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // 标题栏切换钮：点击即锁定 light/dark 并持久化（auto 不写存储）
  const setLockedTheme = useCallback((next: "light" | "dark") => {
    setThemePref(next);
    window.localStorage.setItem("botmaestro.theme", next);
  }, []);

  // 手动切换右栏折叠时持久化（"0"=收起 / "1"=展开；无记录 = 按宽度规则）
  const toggleDetail = useCallback(() => {
    setDetailCollapsed((v) => {
      const next = !v;
      window.localStorage.setItem("botmaestro.detail", next ? "0" : "1");
      return next;
    });
  }, []);

  // 审批超时守卫（V7 P0-5）：120s 到期走既有 decideApproval("deny")；
  // approval.resolved 到达后 pendingApproval 置空，effect 自然清理计时器
  const pendingApprovalId = chat.pendingApproval?.approvalId ?? null;
  useEffect(() => {
    const pa = chat.pendingApproval;
    if (!pa) return undefined;
    const remaining = APPROVAL_MS - (Date.now() - pa.receivedAt);
    const fire = () => {
      showToast("审批超时，已按默认拒绝");
      void chat.decideApproval("deny");
    };
    if (remaining <= 0) {
      fire();
      return undefined;
    }
    const timer = window.setTimeout(fire, remaining);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingApprovalId]);

  // 重命名弹窗参与 Esc 分层（普通弹窗层）
  const closeRename = useCallback(() => setRenameTarget(null), []);
  useDialogEscapeInApp(renameTarget !== null, closeRename);

  // 三栏拖拽调宽（仅改视觉宽度，不触碰任何业务状态）
  const dragRef = useRef<{
    kind: "sidebar" | "detail";
    startX: number;
    startWidth: number;
  } | null>(null);

  const startColumnDrag = (
    kind: "sidebar" | "detail",
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    dragRef.current = {
      kind,
      startX: e.clientX,
      startWidth: kind === "sidebar" ? sidebarWidth : detailWidth,
    };
    e.preventDefault();
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      if (drag.kind === "sidebar") {
        setSidebarWidth(Math.min(420, Math.max(208, drag.startWidth + dx)));
      } else {
        setDetailWidth(Math.min(440, Math.max(224, drag.startWidth - dx)));
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  // 错误提示 → 统一 toast（2.6s 自动消失，V7 规范）
  const toastMessage = chat.error ?? ws.error;
  useEffect(() => {
    if (!toastMessage) return;
    setToast((prev) => ({ id: (prev?.id ?? 0) + 1, message: toastMessage }));
    chat.setError(null);
    ws.setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toastMessage]);

  // 会话对象为小队时，队长 Bot 的引擎徽标
  const captainBot = useMemo(() => {
    if (activeSummary?.session.targetType !== "team") return undefined;
    return ws.allBots.find(
      (b) => b.id === (activeSummary.target as TeamMeta).captainBotId,
    );
  }, [activeSummary, ws.allBots]);

  const activeProject = ws.activeProject;
  const titleBot = isTeamSession ? captainBot : (activeSummary?.target as BotMeta | undefined);
  const engineProbe = findEngineProbe(ws.engines, titleBot?.engine);
  const engineUnavailable = engineProbe ? !engineProbe.installed : false;
  const harnessConnected = ws.connected && chat.connected;
  // 顶部上下文栏展示的工作目录：会话级优先，回退项目级（仅展示，不参与逻辑）
  const displayCwd = activeSession?.cwd ?? activeProject?.cwd ?? null;
  // 空会话态建议问题（点击填入输入框，纯 UI 引导）
  const emptySuggestions = useMemo(
    () =>
      isTeamSession
        ? ["给小队下发一个任务", "汇总各成员当前进展", "拆解一下这个需求"]
        : [
            "帮我梳理一下当前项目结构",
            "总结最近的改动和进展",
            "接下来优先做哪件事？",
          ],
    [isTeamSession],
  );

  // 菜单重命名：直达目标会话（renameTargetId 模式，不再要求先切换）
  const submitMenuRename = () => {
    if (!renameTarget || !renameValue.trim() || renameBusy) return;
    setRenameBusy(true);
    void ws
      .renameSession(renameTarget.id, renameValue.trim())
      .then(() => setRenameTarget(null))
      .catch(() => undefined)
      .finally(() => setRenameBusy(false));
  };

  return (
    <div
      className={`layout${sidebarCollapsed ? " sidebar-collapsed" : ""}${detailCollapsed ? " detail-collapsed" : ""}`}
    >
      <Sidebar
        collapsed={sidebarCollapsed}
        width={sidebarWidth}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        connected={harnessConnected}
        versionTitle={ws.version || chat.version}
        projects={ws.projects}
        sessionsByProject={ws.sessionsByProject}
        activeProjectId={ws.activeProjectId}
        activeSessionId={ws.activeSessionId}
        onSelectProject={ws.selectProject}
        onSelectSession={ws.selectSession}
        onPatchSession={ws.patchSession}
        onNewSession={() => setSessionCreateModal(true)}
        onOpenTaskBoard={() => setTaskBoardOpen(true)}
        onNewProject={() => setProjectModal("create")}
        onOpenSettings={() => setSettingsModal(true)}
        onRequestRename={(session) => {
          setRenameTarget(session);
          setRenameValue(session.name);
        }}
        onRequestDeleteSession={(session) =>
          setConfirmDelete({ kind: "session", session })
        }
      />

      <div
        className="col-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整侧栏宽度"
        onPointerDown={(e) => startColumnDrag("sidebar", e)}
      />

      <div className="main shell">
        <header className="top">
          <div className="top-main">
            <div className="top-title-row">
              <h1>
                {activeSession?.name ?? activeProject?.name ?? "BotMaestro"}
              </h1>
              <button
                type="button"
                className="icon-btn ctx-toggle"
                title={ctxCollapsed ? "展开上下文信息" : "收起上下文信息"}
                aria-label={ctxCollapsed ? "展开上下文信息" : "收起上下文信息"}
                onClick={() =>
                  setCtxCollapsed((v) => {
                    window.localStorage.setItem(
                      "botmaestro.ctxCollapsed",
                      v ? "0" : "1",
                    );
                    return !v;
                  })
                }
              >
                <Icon name={ctxCollapsed ? "chevronDown" : "chevron"} size={14} />
              </button>
            </div>
            {!ctxCollapsed && (
              <div className="ctx-meta">
              <span className="ctx-item">
                <span className="ctx-key">项目</span>
                <span className="ctx-val">{activeProject?.name ?? "—"}</span>
              </span>
              {activeSummary && (
                <span className="ctx-item">
                  <span className="ctx-key">
                    {isTeamSession ? "小队" : "Bot"}
                  </span>
                  <span className="ctx-val">
                    {titleBot?.name ?? "—"}
                    {isTeamSession ? "（队长接单）" : ""}
                  </span>
                </span>
              )}
              {chat.threadId && (
                <span className="ctx-item">
                  <span className="ctx-key">会话</span>
                  <code className="ctx-mono">{chat.threadId}</code>
                </span>
              )}
              {displayCwd && (
                <span className="ctx-item">
                  <span className="ctx-key">目录</span>
                  <code className="ctx-mono" title={displayCwd}>
                    {displayCwd}
                  </code>
                </span>
              )}
              </div>
            )}
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="icon-btn top-toggle"
              title={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              onClick={() => setLockedTheme(theme === "dark" ? "light" : "dark")}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} />
            </button>
            <button
              type="button"
              className="icon-btn top-toggle"
              title={detailCollapsed ? "展开详情面板" : "收起详情面板"}
              aria-label={detailCollapsed ? "展开详情面板" : "收起详情面板"}
              onClick={toggleDetail}
            >
              <Icon name="panel" />
            </button>
            <button
              type="button"
              className="icon-btn top-toggle"
              title="清空会话"
              aria-label="清空会话"
              disabled={!chat.connected || chat.busy || !activeSession}
              onClick={() => void chat.clearSession()}
            >
              <Icon name="eraser" />
            </button>
            <button
              type="button"
              className={`icon-btn top-toggle top-refresh${refreshing ? " spinning" : ""}`}
              title="刷新连接"
              aria-label="刷新连接"
              onClick={refreshConnection}
            >
              <Icon name="refresh" />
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

        {activeProject && (!ctxCollapsed || engineUnavailable) && (
          <div className="detail-strip">
            {!ctxCollapsed && activeProject.sharedPrompt && (
              <span className="prompt" title={activeProject.sharedPrompt}>
                {activeProject.sharedPrompt}
              </span>
            )}
            {engineUnavailable && activeSummary && (
              <span className="warn-strip">
                当前引擎不可用，发送将触发 engine.unavailable
              </span>
            )}
          </div>
        )}

        <TranscriptView
          items={chat.items}
          busy={chat.busy}
          thinkingSeconds={chat.thinkingSeconds}
          pendingApproval={chat.pendingApproval}
          onDecideApproval={(decision) => void chat.decideApproval(decision)}
          hasProject={Boolean(ws.activeProjectId)}
          hasSession={Boolean(activeSession)}
          sessionName={activeSession?.name}
          isTeamSession={isTeamSession}
          suggestions={emptySuggestions}
          onSuggestion={(text) => chat.setDraft(text)}
        />

        {toast && (
          <Toast key={toast.id} toast={toast} onDismiss={dismissToast} />
        )}

        {ws.lastMigration && !migrationDismissed && (
          <div className="migration-banner" role="status">
            <span className="banner-text">
              数据迁移完成：{ws.lastMigration.projectCount} 个项目、
              {ws.lastMigration.sessionCount} 个会话已从旧版数据结构自动迁移
              （原数据已备份）。
            </span>
            <button
              type="button"
              className="secondary small"
              onClick={() => {
                setMigrationDismissed(true);
                ws.dismissMigration();
              }}
            >
              知道了
            </button>
          </div>
        )}

        <ComposerPanel
          chat={chat}
          sessionKey={activeSession?.id ?? "none"}
          hasSession={Boolean(activeSession)}
          disabled={!chat.connected || chat.busy || !activeSession}
          placeholder={
            !activeSession
              ? "先在左栏选择或新建一个会话…"
              : `${isTeamSession ? "发给小队队长" : "输入消息"}…（/ 引入${
                  titleBot?.engine === "deepseek" || titleBot?.engine === "devin" || titleBot?.engine === "opencode" || titleBot?.engine === "kiro" || titleBot?.engine === "grok" || titleBot?.engine === "gemini" ? "技能" : "技能或 MCP"
                }，可粘贴图片）`
          }
          allowMcp={
            titleBot?.engine !== "deepseek" &&
            titleBot?.engine !== "devin" &&
            titleBot?.engine !== "opencode" &&
            titleBot?.engine !== "kiro" &&
            titleBot?.engine !== "grok" &&
            titleBot?.engine !== "gemini"
          }
          engineBadge={
            titleBot
              ? {
                  text: isTeamSession
                    ? `队长 · ${engineLabel(titleBot.engine)}`
                    : engineLabel(titleBot.engine),
                  unavailable: engineUnavailable,
                  title: engineUnavailable
                    ? engineProbe?.detail ?? "引擎不可用"
                    : engineStatusLabel(engineProbe),
                }
              : undefined
          }
          onSubmit={() => void submitMessage()}
        />
      </div>

      {!detailCollapsed && (
        <div
          className="col-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整详情面板宽度"
          onPointerDown={(e) => startColumnDrag("detail", e)}
        />
      )}

      <DetailPanel
        project={activeProject}
        summary={activeSummary}
        captainBot={captainBot}
        engines={ws.engines}
        collapsed={detailCollapsed}
        style={detailCollapsed ? undefined : { width: detailWidth }}
        onRefreshEngines={() => void ws.refreshEngines()}
        onEditProject={() => setProjectModal("edit")}
        onDeleteProject={
          activeProject
            ? () => requestDeleteProject(activeProject)
            : undefined
        }
        onRenameSession={
          activeSession
            ? (name) => ws.renameSession(activeSession.id, name)
            : undefined
        }
        onTogglePin={
          activeSession
            ? () =>
                ws.patchSession(activeSession.id, {
                  pinned: !activeSession.pinned,
                })
            : undefined
        }
        onToggleArchive={
          activeSession
            ? () =>
                ws.patchSession(activeSession.id, {
                  archived: !activeSession.archived,
                })
            : undefined
        }
        onSaveSessionSettings={
          activeSession
            ? (settings) =>
                ws.patchSession(activeSession.id, {
                  // 显式 null 表示清除该字段（服务端 nullish 约定）
                  cwd: settings.cwd.trim() || null,
                  extraPrompt: settings.extraPrompt.trim() || null,
                })
            : undefined
        }
        onDeleteSession={
          activeSession
            ? () => setConfirmDelete({ kind: "session", session: activeSession })
            : undefined
        }
        onEditBot={
          !isTeamSession && titleBot
            ? () => setBotModal({ mode: "edit", bot: titleBot })
            : undefined
        }
        onDeleteBot={
          !isTeamSession && titleBot
            ? () => requestDeleteBot(titleBot)
            : undefined
        }
        onEditTeam={
          isTeamSession && activeSummary
            ? () =>
                setTeamModal({
                  mode: "edit",
                  team: activeSummary.target as TeamMeta,
                })
            : undefined
        }
        onDeleteTeam={
          isTeamSession && activeSummary
            ? () => requestDeleteTeam(activeSummary.target as TeamMeta)
            : undefined
        }
      />

      {/* 弹窗按 DOM 顺序堆叠：设置在最底层，Bot/小队等子弹窗盖在其上，删除确认最顶层 */}
      <SettingsModal
        open={settingsModal}
        onClose={() => setSettingsModal(false)}
        bots={ws.allBots}
        teams={ws.allTeams}
        engines={ws.engines}
        onRefreshEngines={() => void ws.refreshEngines()}
        onCreateBot={() => setBotModal({ mode: "create" })}
        onEditBot={(bot) => setBotModal({ mode: "edit", bot })}
        onDeleteBot={(bot) => requestDeleteBot(bot)}
        onCreateTeam={() => setTeamModal({ mode: "create" })}
        onEditTeam={(team) => setTeamModal({ mode: "edit", team })}
        onDeleteTeam={(team) => requestDeleteTeam(team)}
      />

      <TaskBoardModal
        open={taskBoardOpen}
        onClose={() => setTaskBoardOpen(false)}
        projects={ws.projects}
        bots={ws.allBots}
        teams={ws.allTeams}
      />

      <ProjectModal
        open={projectModal !== null}
        mode={projectModal === "create" ? "create" : "edit"}
        project={activeProject}
        onClose={() => setProjectModal(null)}
        onSave={async (draft) => {
          await ws.saveProject(
            draft,
            projectModal === "edit" ? (activeProject?.id ?? null) : null,
          );
          if (projectModal === "create") {
            showToast("项目已创建", {
              label: "新建会话",
              onAction: () => setSessionCreateModal(true),
            });
          } else {
            showToast("项目已保存");
          }
        }}
      />

      <SessionCreateModal
        open={sessionCreateModal}
        bots={ws.allBots}
        teams={ws.allTeams}
        onClose={() => setSessionCreateModal(false)}
        onCreate={async (input) => {
          await ws.createSession(input);
          showToast("会话已创建");
        }}
        onCreateBot={() => {
          setSessionCreateModal(false);
          setBotModal({ mode: "create" });
        }}
        onCreateTeam={() => {
          setSessionCreateModal(false);
          setTeamModal({ mode: "create" });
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
            showToast("Bot 创建成功", {
              label: "立即建会话",
              onAction: () => setSessionCreateModal(true),
            });
          }
        }}
      />

      <TeamModal
        open={teamModal !== null}
        bots={ws.allBots}
        team={teamModal?.mode === "edit" ? teamModal.team : null}
        onClose={() => setTeamModal(null)}
        onSave={async (draft) => {
          if (teamModal?.mode === "edit") {
            await ws.updateTeam(teamModal.team.id, draft);
          } else {
            await ws.saveTeam(draft);
            showToast("小队创建成功", {
              label: "立即建会话",
              onAction: () => setSessionCreateModal(true),
            });
          }
        }}
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        title={confirmDeleteTitle(confirmDelete)}
        message={confirmDeleteMessage(confirmDelete)}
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
          const run =
            confirmDelete.kind === "bot"
              ? ws.deleteBot(confirmDelete.bot.id)
              : confirmDelete.kind === "team"
                ? ws.deleteTeam(confirmDelete.team.id)
                : confirmDelete.kind === "project"
                  ? ws.deleteProject(confirmDelete.project.id)
                  : ws.deleteSession(confirmDelete.session.id);
          void run.then(done).catch(() => setDeleting(false));
        }}
      />

      {/* 菜单重命名（renameTargetId 模式）：直接编辑目标会话，不要求先切换 */}
      {renameTarget && (
        <div className="modal" role="dialog" aria-modal="true">
          <button
            type="button"
            className="modal-backdrop"
            aria-label="关闭"
            onClick={closeRename}
          />
          <div className="modal-panel narrow">
            <header className="modal-header">
              <h2>重命名会话</h2>
              <button type="button" className="icon-btn" onClick={closeRename}>
                ✕
              </button>
            </header>
            <form
              className="form-grid"
              onSubmit={(e) => {
                e.preventDefault();
                submitMenuRename();
              }}
            >
              <label className="field">
                <span className="field-label">会话名称</span>
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  placeholder={renameTarget.name}
                />
              </label>
              <div className="modal-actions">
                <button
                  type="submit"
                  disabled={renameBusy || !renameValue.trim()}
                >
                  {renameBusy ? "保存中…" : "保存"}
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={closeRename}
                >
                  取消
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );

  // ── 删除请求（先取影响数再确认） ───────────────────────────────────────

  function requestDeleteBot(bot: BotMeta) {
    void fetchTargetImpactSafe("bot", bot.id, (sessionCount) =>
      setConfirmDelete({ kind: "bot", bot, sessionCount }),
    );
  }

  function requestDeleteTeam(team: TeamMeta) {
    void fetchTargetImpactSafe("team", team.id, (sessionCount) =>
      setConfirmDelete({ kind: "team", team, sessionCount }),
    );
  }

  function requestDeleteProject(project: Project) {
    void fetchProjectSessionsSafe(project.id, (sessionCount) =>
      setConfirmDelete({ kind: "project", project, sessionCount }),
    );
  }
}

// ── 影响数获取（失败时按 0 处理，不阻断删除流程） ────────────────────────

async function fetchTargetImpactSafe(
  targetType: "bot" | "team",
  targetId: string,
  onReady: (sessionCount: number) => void,
): Promise<void> {
  try {
    const impact = await fetchTargetImpact(targetType, targetId);
    onReady(impact.sessionCount);
  } catch {
    onReady(0);
  }
}

async function fetchProjectSessionsSafe(
  projectId: string,
  onReady: (sessionCount: number) => void,
): Promise<void> {
  try {
    const list = await fetchProjectSessions(projectId);
    onReady(list.sessions.length);
  } catch {
    onReady(0);
  }
}

function confirmDeleteTitle(confirm: DeleteConfirm): string {
  switch (confirm?.kind) {
    case "team":
      return "删除小队";
    case "project":
      return "删除项目";
    case "session":
      return "删除会话";
    default:
      return "删除 Bot";
  }
}

function confirmDeleteMessage(confirm: DeleteConfirm): string {
  if (!confirm) return "";
  switch (confirm.kind) {
    case "bot":
      return `确定删除 Bot「${confirm.bot.name}」？\n引用该 Bot 的 ${confirm.sessionCount} 个会话及其聊天记录将一并删除，此操作不可恢复。\n（该 Bot 被小队引用时服务端会拒绝删除。）`;
    case "team":
      return `确定删除小队「${confirm.team.name}」？\n引用该小队的 ${confirm.sessionCount} 个会话及其聊天记录将一并删除（小队内 Bot 不受影响），此操作不可恢复。`;
    case "project":
      return `确定删除项目「${confirm.project.name}」？\n项目下 ${confirm.sessionCount} 个会话及其聊天记录将一并删除，此操作不可恢复。`;
    case "session":
      return `确定删除会话「${confirm.session.name}」？\n该会话的全部聊天记录将一并删除，此操作不可恢复。`;
  }
}
