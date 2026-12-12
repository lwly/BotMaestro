import { useEffect, useState } from "react";
import type { Project, SessionMeta, SessionSummary } from "@botmaestro/protocol";
import type { useWorkspace } from "../hooks/useWorkspace.js";
import { escapeStackDepth } from "../hooks/useDialogEscape.js";
import { Icon } from "./Icon.js";

type Workspace = ReturnType<typeof useWorkspace>;

/** 会话菜单视口 clamp 用估宽（min-width 148 + padding/边框余量）。 */
const SESSION_MENU_WIDTH = 168;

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

export interface SidebarProps {
  collapsed: boolean;
  width: number;
  onToggleCollapse: () => void;
  connected: boolean;
  /** 连接状态点 title（版本号）。 */
  versionTitle?: string;
  projects: Project[];
  sessionsByProject: Record<string, SessionSummary[]>;
  activeProjectId: string | null;
  activeSessionId: string | null;
  onSelectProject: Workspace["selectProject"];
  onSelectSession: Workspace["selectSession"];
  onPatchSession: Workspace["patchSession"];
  onNewSession: () => void;
  onOpenTaskBoard: () => void;
  onNewProject: () => void;
  onOpenSettings: () => void;
  onRequestRename: (session: SessionMeta) => void;
  onRequestDeleteSession: (session: SessionMeta) => void;
}

/** 左栏：品牌/导航 + 项目→会话树形导航 + 归档折叠 + 收起态 rail。 */
export function Sidebar(props: SidebarProps) {
  const {
    collapsed,
    width,
    onToggleCollapse,
    connected,
    versionTitle,
    projects,
    sessionsByProject,
    activeProjectId,
    activeSessionId,
    onSelectProject,
    onSelectSession,
    onPatchSession,
    onNewSession,
    onOpenTaskBoard,
    onNewProject,
    onOpenSettings,
    onRequestRename,
    onRequestDeleteSession,
  } = props;

  // 纯 UI 状态：树形节点展开/收起、每项目归档折叠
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

  // 切换项目时自动展开对应树形节点（纯 UI）
  useEffect(() => {
    if (!activeProjectId) return;
    setExpandedProjects((prev) =>
      prev[activeProjectId] ? prev : { ...prev, [activeProjectId]: true },
    );
  }, [activeProjectId]);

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
          className={s.session.id === activeSessionId ? "active" : ""}
          title={
            s.preview ? `${s.session.name}\n${s.preview}` : s.session.name
          }
          onClick={() =>
            void onSelectSession(s.session.id, s.session.projectId)
          }
        >
          <span className="name">
            {s.session.pinned && !opts?.archived && (
              <span className="pin-mark" title="已置顶">
                <Icon name="pin" size={12} />
              </span>
            )}
            <span className="session-name-text">{s.session.name}</span>
            {(opts?.archived || s.session.targetType === "team") && (
              <span
                className={`badge${s.session.targetType === "team" ? " team" : ""}`}
              >
                {opts?.archived ? "已归档" : "小队"}
              </span>
            )}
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
            <Icon name="more" size={14} />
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
                  void onPatchSession(s.session.id, { archived: false });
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
                    void onPatchSession(s.session.id, {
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
                    onRequestRename(s.session);
                    setSessionMenu(null);
                  }}
                >
                  ✏️ 重命名
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void onPatchSession(s.session.id, { archived: true });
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
                onRequestDeleteSession(s.session);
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

  return (
    <aside
      className="sidebar"
      style={collapsed ? undefined : { width }}
    >
      <div className="sidebar-head">
        {!collapsed && (
          <span className="brand">
            <span className="brand-mark" aria-hidden="true">B</span>
            <strong>BotMaestro</strong>
            <span
              className={`dot ${connected ? "on" : ""}`}
              title={connected ? versionTitle : "未连接"}
            />
          </span>
        )}
        <button
          type="button"
          className="icon-btn collapse-btn"
          title={collapsed ? "展开侧栏" : "收起侧栏"}
          aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
          onClick={onToggleCollapse}
        >
          <Icon name="sidebar" />
        </button>
      </div>

      {!collapsed && (
        <>
          <nav className="side-nav">
            <button
              type="button"
              title="新建会话（当前项目）"
              disabled={!activeProjectId}
              onClick={onNewSession}
            >
              <Icon name="compose" />
              <span>新会话</span>
            </button>
            <button
              type="button"
              onClick={onOpenTaskBoard}
              disabled={!connected}
            >
              <Icon name="board" />
              <span>任务看板</span>
            </button>
          </nav>

          <div className="section-label row">
            <span>项目</span>
            <button
              type="button"
              className="icon-btn section-add"
              title="新建项目"
              aria-label="新建项目"
              onClick={onNewProject}
            >
              <Icon name="plus" size={14} />
            </button>
          </div>

          {/* 项目 → 会话 树形导航 */}
          <ul className="bot-list tree-root">
            {projects.map((p) => {
              const projectSessions = sessionsByProject[p.id] ?? [];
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
                    className={`tree-project-row${p.id === activeProjectId ? " active" : ""}`}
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
                        <Icon name="chevron" size={12} />
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tree-name"
                      title={p.name}
                      onClick={() => void onSelectProject(p.id)}
                    >
                      <Icon name="folder" size={15} />
                      <span className="session-name-text">{p.name}</span>
                    </button>
                    <button
                      type="button"
                      className="tree-add"
                      title="在此项目新建会话"
                      aria-label={`在项目 ${p.name} 新建会话`}
                      onClick={onNewSession}
                    >
                      <Icon name="compose" size={13} />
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
                          暂无会话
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
            {projects.length === 0 && (
              <li className="empty-hint">暂无项目，点「项目」右侧的 + 新建。</li>
            )}
          </ul>

          <footer className="sidebar-footer">
            <button
              type="button"
              onClick={onOpenSettings}
              disabled={!connected}
            >
              <Icon name="settings" />
              <span>设置</span>
            </button>
          </footer>
        </>
      )}

      {collapsed && (
        <>
          {/* 收起态：App 图标（含连接状态点） */}
          <div
            className="rail-app-icon"
            title={`BotMaestro${connected ? "（已连接）" : "（未连接）"}`}
          >
            B
            <span
              className={`rail-status-dot${connected ? " on" : ""}`}
              aria-hidden="true"
            />
          </div>

          {/* 收起态：项目列表（点击选中并展开侧栏） */}
          <ul className="rail-projects" aria-label="项目列表">
            {projects.map((p) => {
              const count = (sessionsByProject[p.id] ?? []).filter(
                (s) => !s.session.archived,
              ).length;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`rail-project-btn${
                      p.id === activeProjectId ? " active" : ""
                    }`}
                    title={`${p.name}（${count} 个会话）`}
                    aria-label={p.name}
                    onClick={() => {
                      if (p.id !== activeProjectId) {
                        void onSelectProject(p.id);
                      }
                      onToggleCollapse();
                    }}
                  >
                    {p.name.slice(0, 1)}
                    {count > 0 && <em className="rail-count">{count}</em>}
                  </button>
                </li>
              );
            })}
            {projects.length === 0 && (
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
              disabled={!connected}
              onClick={onOpenSettings}
            >
              <Icon name="settings" />
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
