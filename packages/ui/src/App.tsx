import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
  BotMeta,
  Project,
  SessionMeta,
  SessionSummary,
  TeamMeta,
} from "@botmaestro/protocol";
import {
  engineLabel,
  fetchProjectSessions,
  fetchTargetImpact,
} from "./api.js";
import { APPROVAL_MS, useHarnessChat } from "./hooks/useHarnessChat.js";
import {
  escapeStackDepth,
  useDialogEscape as useDialogEscapeInApp,
} from "./hooks/useDialogEscape.js";
import { useWorkspace } from "./hooks/useWorkspace.js";
import { ApprovalCard } from "./components/ApprovalCard.js";
import { BotModal } from "./components/BotModal.js";
import {
  ComposerAttach,
  type ComposerSlash,
} from "./components/ComposerAttach.js";
import { ConfirmDialog } from "./components/ConfirmDialog.js";
import { DetailPanel } from "./components/DetailPanel.js";
import { Markdown } from "./components/Markdown.js";
import { MessageMeta } from "./components/MessageMeta.js";
import { ProjectModal } from "./components/ProjectModal.js";
import { SessionCreateModal } from "./components/SessionCreateModal.js";
import { SettingsModal } from "./components/SettingsModal.js";
import { TaskBoardModal } from "./components/TaskBoardModal.js";
import { TeamModal } from "./components/TeamModal.js";
import { Toast, type ToastAction, type ToastState } from "./components/Toast.js";
import { ToolSteps } from "./components/ToolSteps.js";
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

/** 会话菜单视口 clamp 用估宽（min-width 148 + padding/边框余量）。 */
const SESSION_MENU_WIDTH = 168;

/** 项目彩点（V7 proj-dot）：按项目 id 散列到 5 个身份色。 */
function projectColorIndex(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash % 5;
}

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

export function App() {
  const ws = useWorkspace();
  const activeSummary = ws.activeSession;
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
  // 纯 UI 状态：树形节点展开/收起、每项目归档折叠、侧栏/详情面板折叠、三栏拖拽宽度
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({});
  const [archivedOpen, setArchivedOpen] = useState<Record<string, boolean>>({});
  // 会话「⋯」二级菜单：记录打开的会话与菜单锚点（fixed 定位，按触发钮 rect 锚定 + 视口 clamp）
  const [sessionMenu, setSessionMenu] = useState<{
    sessionId: string;
    top: number;
    right: number;
  } | null>(null);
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const transcriptRef = useRef<HTMLElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const slashRef = useRef<ComposerSlash | null>(null);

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

  // 会话菜单打开期间点击外部（菜单与 ⋯ 按钮之外）即关闭
  useEffect(() => {
    if (!sessionMenu) return;
    const close = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(".session-menu") ||
        target?.closest(".session-more-btn")
      ) {
        return;
      }
      setSessionMenu(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [sessionMenu]);

  // Esc 分层（V7 P1-3）：菜单层仅在无弹窗（slash → confirm → modal 均未持有）时响应
  useEffect(() => {
    if (!sessionMenu) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (escapeStackDepth() > 0) return;
      e.preventDefault();
      setSessionMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sessionMenu]);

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

  // composer 高度：null = 随内容自适应；数字 = 手动拖拽设定（上下拉高）
  const [composerHeight, setComposerHeight] = useState<number | null>(null);
  const [composerResizing, setComposerResizing] = useState(false);
  const composerDragRef = useRef<{ startY: number; startH: number } | null>(
    null,
  );

  const startComposerResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = composerRef.current;
    if (!el) return;
    composerDragRef.current = {
      startY: e.clientY,
      startH: composerHeight ?? el.offsetHeight,
    };
    setComposerResizing(true);
    document.body.style.userSelect = "none";
    e.preventDefault();
  };

  useEffect(() => {
    if (!composerResizing) return undefined;
    const onMove = (e: PointerEvent) => {
      const drag = composerDragRef.current;
      if (!drag) return;
      // 向上拖增高、向下拖减低
      const next = Math.min(
        420,
        Math.max(72, drag.startH - (e.clientY - drag.startY)),
      );
      setComposerHeight(next);
    };
    const onUp = () => {
      composerDragRef.current = null;
      setComposerResizing(false);
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [composerResizing]);

  // composer 高度：手动拖拽优先，否则随内容自适应多行内容（仅视觉行为）
  // 默认至少 3 行高，避免空内容时输入框过扁
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    if (composerHeight !== null) {
      el.style.height = `${composerHeight}px`;
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 72), 200)}px`;
  }, [chat.draft, composerHeight]);

  // 切换项目时自动展开对应树形节点（纯 UI）
  const activePid = ws.activeProjectId;
  useEffect(() => {
    if (!activePid) return;
    setExpandedProjects((prev) =>
      prev[activePid] ? prev : { ...prev, [activePid]: true },
    );
  }, [activePid]);

  // 消息变化时自动滚到底部（内容在流式增长时持续跟随）
  const lastItem = chat.items[chat.items.length - 1];
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [chat.items.length, lastItem?.text]);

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

  /**
   * 树形会话节点：标题 + 徽章 | 相对时间，hover 露出操作。
   * archived 变体：徽章显示「已归档」，操作为取消归档（普通节点为置顶切换）。
   */
  const renderSessionNode = (
    s: SessionSummary,
    opts?: { archived?: boolean },
  ) => {
    const menuOpen = sessionMenu?.sessionId === s.session.id;
    return (
      <li
        key={s.session.id}
        className={`session-item${menuOpen ? " menu-open" : ""}`}
      >
        <button
          type="button"
          className={s.session.id === ws.activeSessionId ? "active" : ""}
          title={
            s.preview ? `${s.session.name}\n${s.preview}` : s.session.name
          }
          onClick={() =>
            void ws.selectSession(s.session.id, s.session.projectId)
          }
        >
          <span className="name">
            {s.session.pinned && !opts?.archived && (
              <span className="pin-mark" title="已置顶">
                📌
              </span>
            )}
            <span className="session-name-text">{s.session.name}</span>
            <span
              className={`badge${s.session.targetType === "team" ? " team" : ""}`}
            >
              {opts?.archived
                ? "已归档"
                : s.session.targetType === "team"
                  ? "小队"
                  : "Bot"}
            </span>
          </span>
          <span
            className="session-time"
            title={new Date(s.session.createdAt).toLocaleString("zh-CN", {
              hour12: false,
            })}
          >
            {formatRelativeTime(s.session.createdAt)}
          </span>
        </button>
        <span className="session-item-actions">
          <button
            type="button"
            className="icon-btn session-more-btn"
            title="更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(e) => {
              if (menuOpen) {
                setSessionMenu(null);
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              // 视口 clamp（V7）：菜单右缘距右边至少 8px，左缘不出视口
              const right = Math.max(
                8,
                Math.min(
                  window.innerWidth - rect.right,
                  window.innerWidth - SESSION_MENU_WIDTH - 8,
                ),
              );
              setSessionMenu({
                sessionId: s.session.id,
                top: rect.bottom + 4,
                right,
              });
            }}
          >
            ⋯
          </button>
        </span>
        {menuOpen && sessionMenu && (
          <div
            className="session-menu"
            role="menu"
            style={{
              top: sessionMenu.top,
              right: sessionMenu.right,
              ...(sessionMenu.top > window.innerHeight - 210
                ? {
                    top: "auto",
                    bottom: window.innerHeight - sessionMenu.top + 12,
                  }
                : {}),
            }}
          >
            {opts?.archived ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void ws.patchSession(s.session.id, { archived: false });
                  setSessionMenu(null);
                }}
              >
                📤 取消归档
              </button>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void ws.patchSession(s.session.id, {
                      pinned: !s.session.pinned,
                    });
                    setSessionMenu(null);
                  }}
                >
                  {s.session.pinned ? "📍 取消置顶" : "📌 置顶"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRenameTarget(s.session);
                    setRenameValue(s.session.name);
                    setSessionMenu(null);
                  }}
                >
                  ✏️ 重命名
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void ws.patchSession(s.session.id, { archived: true });
                    setSessionMenu(null);
                  }}
                >
                  📦 归档
                </button>
              </>
            )}
            <div className="session-menu-divider" />
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={() => {
                setConfirmDelete({ kind: "session", session: s.session });
                setSessionMenu(null);
              }}
            >
              🗑 删除
            </button>
          </div>
        )}
      </li>
    );
  };

  // 消息流节点：日期分隔（V7 day-sep）+ 消息气泡
  const threadNodes: ReactNode[] = [];
  let lastDay: string | null = null;
  for (const m of chat.items) {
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
    <div
      className={`layout${sidebarCollapsed ? " sidebar-collapsed" : ""}${detailCollapsed ? " detail-collapsed" : ""}`}
    >
      <aside
        className="sidebar"
        style={sidebarCollapsed ? undefined : { width: sidebarWidth }}
      >
        <div className="sidebar-head">
          {!sidebarCollapsed && (
            <>
              <strong>BotMaestro</strong>
              <span
                className={`dot ${harnessConnected ? "on" : ""}`}
                title={harnessConnected ? ws.version || chat.version : "未连接"}
              />
            </>
          )}
          <button
            type="button"
            className="icon-btn collapse-btn"
            title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            onClick={() => setSidebarCollapsed((v) => !v)}
          >
            {sidebarCollapsed ? "»" : "«"}
          </button>
        </div>

        {!sidebarCollapsed && (
          <>
            <div className="section-label row">
              <span>项目</span>
              <span className="section-actions">
                <button
                  type="button"
                  className="linkish"
                  title="新建会话（当前项目）"
                  disabled={!ws.activeProjectId}
                  onClick={() => setSessionCreateModal(true)}
                >
                  ＋ 新会话
                </button>
                <button
                  type="button"
                  className="linkish"
                  title="新建项目"
                  onClick={() => setProjectModal("create")}
                >
                  + 项目
                </button>
              </span>
            </div>

            {/* 项目 → 会话 树形导航 */}
            <ul className="bot-list tree-root">
              {ws.projects.map((p) => {
                const projectSessions = ws.sessionsByProject[p.id] ?? [];
                const visible = projectSessions.filter(
                  (s) => !s.session.archived,
                );
                const archived = projectSessions.filter(
                  (s) => s.session.archived,
                );
                const expanded = expandedProjects[p.id] ?? false;
                const archivedShown = archivedOpen[p.id] ?? false;
                return (
                  <li key={p.id} className="tree-project">
                    <div
                      className={`tree-project-row${p.id === ws.activeProjectId ? " active" : ""}`}
                    >
                      <button
                        type="button"
                        className="tree-chevron"
                        title={expanded ? "收起" : "展开"}
                        aria-label={expanded ? "收起项目" : "展开项目"}
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedProjects((prev) => ({
                            ...prev,
                            [p.id]: !expanded,
                          }))
                        }
                      >
                        <span
                          className={`group-arrow${expanded ? " open" : ""}`}
                          aria-hidden="true"
                        >
                          ▸
                        </span>
                      </button>
                      <button
                        type="button"
                        className="tree-name"
                        title={p.name}
                        onClick={() => void ws.selectProject(p.id)}
                      >
                        <span
                          className={`proj-dot c${projectColorIndex(p.id)}`}
                          aria-hidden="true"
                        />
                        <span className="session-name-text">{p.name}</span>
                      </button>
                      <button
                        type="button"
                        className="tree-add"
                        title="在此项目新建会话"
                        aria-label={`在项目 ${p.name} 新建会话`}
                        onClick={() => setSessionCreateModal(true)}
                      >
                        ＋
                      </button>
                      {visible.length > 0 && (
                        <span className="tree-count">{visible.length}</span>
                      )}
                    </div>
                    {expanded && (
                      <ul className="bot-list session-list tree-sessions">
                        {visible.map((s) => renderSessionNode(s))}
                        {visible.length === 0 && archived.length === 0 && (
                          <li className="empty-hint">
                            暂无会话，点上方「＋ 新会话」开始对话。
                          </li>
                        )}
                        {archived.length > 0 && (
                          <li className="archived-block">
                            <button
                              type="button"
                              className="linkish archived-toggle"
                              onClick={() =>
                                setArchivedOpen((prev) => ({
                                  ...prev,
                                  [p.id]: !archivedShown,
                                }))
                              }
                            >
                              已归档（{archived.length}）
                              {archivedShown ? " ▾" : " ▸"}
                            </button>
                            {archivedShown && (
                              <ul className="bot-list session-list archived-list">
                                {archived.map((s) =>
                                  renderSessionNode(s, { archived: true }),
                                )}
                              </ul>
                            )}
                          </li>
                        )}
                      </ul>
                    )}
                  </li>
                );
              })}
              {ws.projects.length === 0 && (
                <li className="empty-hint">暂无项目，点上方「+ 项目」新建。</li>
              )}
            </ul>

            <footer className="sidebar-footer">
              <button
                type="button"
                className="secondary"
                onClick={() => setTaskBoardOpen(true)}
                disabled={!harnessConnected}
              >
                📋 任务看板
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setSettingsModal(true)}
                disabled={!harnessConnected}
              >
                ⚙ 设置
              </button>
            </footer>
          </>
        )}

        {sidebarCollapsed && (
          <>
            {/* 收起态：App 图标（含连接状态点） */}
            <div
              className="rail-app-icon"
              title={`BotMaestro${harnessConnected ? "（已连接）" : "（未连接）"}`}
            >
              B
              <span
                className={`rail-status-dot${harnessConnected ? " on" : ""}`}
                aria-hidden="true"
              />
            </div>

            {/* 收起态：项目列表（点击选中并展开侧栏） */}
            <ul className="rail-projects" aria-label="项目列表">
              {ws.projects.map((p) => {
                const count = (ws.sessionsByProject[p.id] ?? []).filter(
                  (s) => !s.session.archived,
                ).length;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`rail-project-btn${
                        p.id === ws.activeProjectId ? " active" : ""
                      }`}
                      title={`${p.name}（${count} 个会话）`}
                      aria-label={p.name}
                      onClick={() => {
                        if (p.id !== ws.activeProjectId) {
                          void ws.selectProject(p.id);
                        }
                        setSidebarCollapsed(false);
                      }}
                    >
                      {p.name.slice(0, 1)}
                      {count > 0 && <em className="rail-count">{count}</em>}
                    </button>
                  </li>
                );
              })}
              {ws.projects.length === 0 && (
                <li className="rail-empty" title="暂无项目">
                  …
                </li>
              )}
            </ul>

            <div className="sidebar-rail">
              <button
                type="button"
                className="icon-btn rail-btn"
                title="设置"
                aria-label="设置"
                disabled={!harnessConnected}
                onClick={() => setSettingsModal(true)}
              >
                ⚙
              </button>
            </div>
          </>
        )}
      </aside>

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
                {ctxCollapsed ? "▾" : "▴"}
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
            {titleBot && (
              <span
                className={`pill engine-${titleBot.engine}${engineUnavailable ? " unavailable" : ""}`}
                title={
                  engineUnavailable
                    ? engineProbe?.detail ?? "引擎不可用"
                    : engineStatusLabel(engineProbe)
                }
              >
                {isTeamSession
                  ? `队长 · ${engineLabel(titleBot.engine)}`
                  : engineLabel(titleBot.engine)}
                {engineUnavailable ? " · 不可用" : ""}
              </span>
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
              {theme === "dark" ? "☀️" : "🌙"}
            </button>
            <button
              type="button"
              className="icon-btn top-toggle"
              title={detailCollapsed ? "展开详情面板" : "收起详情面板"}
              aria-label={detailCollapsed ? "展开详情面板" : "收起详情面板"}
              onClick={toggleDetail}
            >
              {detailCollapsed ? "◧" : "◨"}
            </button>
            <button
              type="button"
              className="secondary small"
              disabled={!chat.connected || chat.busy || !activeSession}
              onClick={() => void chat.clearSession()}
            >
              清空会话
            </button>
            <button
              type="button"
              className={`icon-btn top-toggle top-refresh${refreshing ? " spinning" : ""}`}
              title="刷新连接"
              aria-label="刷新连接"
              onClick={refreshConnection}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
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

        <main className="transcript" ref={transcriptRef}>
          {!ws.activeProjectId ? (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                🗂️
              </div>
              <h2>欢迎使用 BotMaestro</h2>
              <p>暂无项目。点左栏「+ 项目」新建一个项目，再在其中创建会话。</p>
            </div>
          ) : !activeSession ? (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                💬
              </div>
              <h2>尚无选中会话</h2>
              <p>点「＋ 新会话」选择一个 Bot 或小队开始对话。</p>
            </div>
          ) : chat.items.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                {isTeamSession ? "👥" : "🤖"}
              </div>
              <h2>
                {isTeamSession
                  ? "开始与小队协作"
                  : `与 ${activeSession.name} 对话`}
              </h2>
              <p>
                {isTeamSession
                  ? "发给本小队的任务由队长接收，成员回报与汇总会在本会话内展示。"
                  : `对话将单独保存在本项目下，随时可以开始。`}
              </p>
              <div className="empty-suggest" role="list">
                {emptySuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="listitem"
                    title="点击填入输入框"
                    onClick={() => chat.setDraft(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="thread">
            {threadNodes}
            {chat.busy && !chat.items.some((m) => m.streaming) && (
              <div className="thinking-row" aria-live="polite">
                <span className="thinking-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                思考中 · {chat.thinkingSeconds}s
              </div>
            )}
            {chat.pendingApproval && (
              <ApprovalCard
                pending={chat.pendingApproval}
                onDecide={(decision) => void chat.decideApproval(decision)}
              />
            )}
          </div>
        </main>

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

        <footer className="composer">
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
          {/* V7 composer：编辑行在上、工具栏在下，同一卡片容器 */}
          <div
            className={`composer-card${composerResizing ? " resizing" : ""}`}
          >
            <div
              className={`composer-resize${composerResizing ? " active" : ""}`}
              role="separator"
              aria-label="拖拽调整输入框高度，双击恢复自动"
              title="拖拽调整高度 · 双击恢复自动"
              onPointerDown={startComposerResize}
              onDoubleClick={() => setComposerHeight(null)}
            />
            <ComposerAttach
              key={activeSession?.id ?? "none"}
              slashRef={slashRef}
              inputRef={composerRef}
              disabled={!chat.connected || chat.busy || !activeSession}
              allowMcp={titleBot?.engine !== "deepseek"}
              draft={chat.draft}
              onDraft={chat.setDraft}
              skillIds={chat.skillIds}
              mcpServerIds={chat.mcpServerIds}
              onSkillIds={chat.setSkillIds}
              onMcpServerIds={chat.setMcpServerIds}
            />
            {chat.pendingImages.length > 0 && (
              <div className="composer-chips">
                {chat.pendingImages.map((img, i) => (
                  <div
                    key={`${i}-${img.base64.slice(0, 16)}`}
                    className="composer-thumb"
                  >
                    <img
                      src={`data:${img.mime};base64,${img.base64}`}
                      alt={`附件 ${i + 1}`}
                    />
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
                <button
                  type="button"
                  className="chip-explain"
                  title="在输入框填入图片解读提示"
                  onClick={() =>
                    chat.setDraft(
                      chat.draft.trim()
                        ? `${chat.draft.trimEnd()}\n请解释这张图片。`
                        : "请解释这张图片。",
                    )
                  }
                >
                  解释图片 →
                </button>
              </div>
            )}
            <textarea
              ref={composerRef}
              rows={1}
              placeholder={
                !activeSession
                  ? "先在左栏选择或新建一个会话…"
                  : `${isTeamSession ? "发给小队队长" : "输入消息"}…（/ 引入${
                      titleBot?.engine === "deepseek" ? "技能" : "技能或 MCP"
                    }，可粘贴图片）`
              }
              value={chat.draft}
              disabled={!chat.connected || chat.busy || !activeSession}
              onChange={(e) => {
                chat.setDraft(e.target.value);
                slashRef.current?.onCaret(
                  e.target.selectionStart ?? e.target.value.length,
                );
              }}
              onClick={(e) =>
                slashRef.current?.onCaret(
                  e.currentTarget.selectionStart ?? e.currentTarget.value.length,
                )
              }
              onSelect={(e) =>
                slashRef.current?.onCaret(
                  e.currentTarget.selectionStart ?? e.currentTarget.value.length,
                )
              }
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
                if (slashRef.current?.onKeyDown(e)) return;
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void chat.submit();
                }
              }}
            />
            <div className="composer-toolbar">
              <button
                type="button"
                className="tool-btn tool-add"
                title="添加图片"
                aria-label="添加图片"
                disabled={!chat.connected || chat.busy || !activeSession}
                onClick={() => fileInputRef.current?.click()}
              >
                ＋
              </button>
              <span className="tool-divider" aria-hidden="true" />
              <div className="tool-quick">
                <button
                  type="button"
                  className="tool-btn"
                  title="添加图片"
                  disabled={!chat.connected || chat.busy || !activeSession}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <span aria-hidden="true">🖼️</span>
                  <span>图片</span>
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  title="新建会话"
                  disabled={!harnessConnected}
                  onClick={() => setSessionCreateModal(true)}
                >
                  <span aria-hidden="true">💬</span>
                  <span>新会话</span>
                </button>
              </div>
              <div className="tool-spacer" />
              {(chat.busy || chat.activeTurnId) && (
                <button
                  type="button"
                  className="tool-btn tool-stop"
                  title="停止当前生成"
                  disabled={!chat.activeTurnId}
                  onClick={() => void chat.stop()}
                >
                  <span aria-hidden="true">■</span>
                  <span>停止</span>
                </button>
              )}
              <button
                type="button"
                className="send-btn"
                aria-label="发送"
                title="发送（Enter）"
                disabled={
                  !chat.connected ||
                  chat.busy ||
                  !activeSession ||
                  (!chat.draft.trim() && chat.pendingImages.length === 0)
                }
                onClick={() => void chat.submit()}
              >
                ↑
              </button>
            </div>
          </div>
        </footer>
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

/** 相对时间文案（基于 createdAt，仅展示用途）：刚刚 / N分钟前 / N小时前 / N天前 / 落款日期。 */
function formatRelativeTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const MIN = 60_000;
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  if (diff < MIN) return "刚刚";
  if (diff < HOUR) return `${Math.floor(diff / MIN)}分钟前`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}小时前`;
  if (diff < 30 * DAY) return `${Math.floor(diff / DAY)}天前`;
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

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
