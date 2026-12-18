import type {
  BotMeta,
  EngineId,
  HealthResponse,
  MigrationSummary,
  Project,
  ProbeResult,
  SessionCreate,
  SessionMeta,
  SessionPatch,
  SessionSummary,
  TeamMeta,
} from "@botmaestro/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createBot,
  createProject,
  createSession as createSessionApi,
  createTeam,
  deleteBot as deleteBotApi,
  deleteProject as deleteProjectApi,
  deleteSession as deleteSessionApi,
  deleteTeam as deleteTeamApi,
  fetchBots,
  fetchEnginesStatus,
  fetchHealth,
  fetchProjectSessions,
  fetchProjects,
  fetchTeams,
  patchProject,
  patchSession as patchSessionApi,
  updateBot as updateBotApi,
  updateTeam as updateTeamApi,
} from "../api.js";
import { newEntityId } from "../util/ids.js";
import {
  HEALTH_RECONNECT_MS,
  isHarnessReachable,
} from "../util/health-poll.js";

/** 项目/会话/全局列表定时同步间隔 */
const WORKSPACE_SYNC_MS = 5_000;

export type ProjectDraft = {
  name: string;
  sharedPrompt: string;
  cwd: string;
};

export type BotDraft = {
  name: string;
  engine: EngineId;
  model: string;
  prompt: string;
  skillIds: string[];
  mcpServerIds: string[];
};

export type TeamDraft = {
  name: string;
  captainBotId: string;
  memberBotIds: string[];
};

/** 会话列表排序：置顶优先，其余按创建时间倒序（新的在前）。 */
function sortSessions(list: SessionSummary[]): SessionSummary[] {
  return [...list].sort((a, b) => {
    if (a.session.pinned !== b.session.pinned) {
      return a.session.pinned ? -1 : 1;
    }
    return b.session.createdAt.localeCompare(a.session.createdAt);
  });
}

export function useWorkspace() {
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  /** 树形侧栏缓存：projectId → 全部会话（含归档，置顶优先排序）。 */
  const [sessionsByProject, setSessionsByProject] = useState<
    Record<string, SessionSummary[]>
  >({});
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [allBots, setAllBots] = useState<BotMeta[]>([]);
  const [allTeams, setAllTeams] = useState<TeamMeta[]>([]);
  const [engines, setEngines] = useState<ProbeResult[]>([]);
  const [lastMigration, setLastMigration] = useState<MigrationSummary | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.session.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  /** 归档会话默认从会话列表隐藏；「已归档」折叠区单独展示。 */
  const visibleSessions = useMemo(
    () => sessions.filter((s) => !s.session.archived),
    [sessions],
  );
  const archivedSessions = useMemo(
    () => sessions.filter((s) => s.session.archived),
    [sessions],
  );

  /** 拉取项目会话列表并保持排序；同时写入树形缓存（供树形侧栏即时刷新）。 */
  const loadSessions = useCallback(async (projectId: string) => {
    const list = await fetchProjectSessions(projectId);
    const sorted = sortSessions(list.sessions);
    setSessions(sorted);
    setSessionsByProject((prev) => ({ ...prev, [projectId]: sorted }));
    return list.sessions;
  }, []);

  /**
   * 树形侧栏：拉取所有项目的会话写入缓存（单个项目失败保留旧值，不阻断整体）。
   * 复用现有 GET /projects/:pid/sessions，未新增后端能力。
   */
  const loadAllSessions = useCallback(async (pids: string[]) => {
    const entries = await Promise.all(
      pids.map(async (pid) => {
        try {
          const list = await fetchProjectSessions(pid);
          return [pid, sortSessions(list.sessions)] as const;
        } catch {
          return [pid, null] as const;
        }
      }),
    );
    const loaded: Record<string, SessionSummary[]> = {};
    for (const [pid, list] of entries) {
      if (list) loaded[pid] = list;
    }
    setSessionsByProject((prev) => {
      const next = { ...prev, ...loaded };
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
    });
    return loaded;
  }, []);

  const refreshLists = useCallback(async () => {
    const [bots, teams, engineList] = await Promise.all([
      fetchBots(),
      fetchTeams(),
      fetchEnginesStatus().catch(() => [] as ProbeResult[]),
    ]);
    setAllBots(bots);
    setAllTeams(teams);
    setEngines(engineList);
  }, []);

  const refreshProjects = useCallback(async () => {
    const list = await fetchProjects();
    setProjects((prev) =>
      JSON.stringify(prev) === JSON.stringify(list) ? prev : list,
    );
    return list;
  }, []);

  // ── 初始连接：health → 项目列表 → 选中默认项目与其第一个会话 ──────────
  useEffect(() => {
    void (async () => {
      try {
        const health = await fetchHealth();
        setConnected(isHarnessReachable(health));
        setVersion(health.version);
        setEngines(health.engines);
        if (health.lastMigration) setLastMigration(health.lastMigration);
        if (!isHarnessReachable(health)) {
          setError("无法连接 Harness");
          return;
        }
        const list = await fetchProjects();
        setProjects(list);
        await refreshLists();
        const initial = list.find((p) => p.id === "work") ?? list[0];
        const loaded = await loadAllSessions(list.map((p) => p.id));
        if (initial) {
          setActiveProjectId(initial.id);
          setSessions(loaded[initial.id] ?? []);
          setActiveSessionId(loaded[initial.id]?.[0]?.session.id ?? null);
        }
        setError(null);
      } catch {
        setConnected(false);
        setError("无法连接 Harness");
      }
    })();
  }, [loadSessions, loadAllSessions, refreshLists]);

  // ── 断线重连：轮询 /health，恢复后重新拉取列表（不阻塞横幅消失） ────────
  useEffect(() => {
    if (connected) return undefined;
    let cancelled = false;
    const tick = async () => {
      try {
        const health: HealthResponse = await fetchHealth();
        if (cancelled || !isHarnessReachable(health)) return;
        setVersion(health.version);
        if (health.lastMigration) setLastMigration(health.lastMigration);
        const list = await fetchProjects();
        if (cancelled) return;
        setProjects(list);
        // 树形会话缓存放后台刷新，不阻塞横幅消失
        void loadAllSessions(list.map((p) => p.id)).catch(() => undefined);
        // 先恢复连接状态，慢的列表/引擎深探测放后台，不阻塞横幅消失。
        setConnected(true);
        setError(null);
        void refreshLists().catch(() => undefined);
        setActiveProjectId((cur) =>
          cur && list.some((p) => p.id === cur) ? cur : (list[0]?.id ?? null),
        );
      } catch {
        /* stay disconnected */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), HEALTH_RECONNECT_MS);
    // 后台标签页会被浏览器重度节流：回到前台/恢复联网时立即探测一次。
    const kick = () => {
      if (!cancelled) void tick();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") kick();
    };
    window.addEventListener("online", kick);
    window.addEventListener("focus", kick);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("online", kick);
      window.removeEventListener("focus", kick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [connected, loadAllSessions, refreshLists]);

  // ── 定时同步：项目/会话/Bot/小队自动刷新（含其他标签页的改动） ─────────
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  useEffect(() => {
    if (!connected) return undefined;
    let cancelled = false;
    const sync = async () => {
      try {
        const [projectList, bots, teams, health] = await Promise.all([
          fetchProjects(),
          fetchBots(),
          fetchTeams(),
          fetchHealth(),
        ]);
        if (cancelled) return;
        setProjects((prev) =>
          JSON.stringify(prev) === JSON.stringify(projectList) ? prev : projectList,
        );
        setAllBots((prev) =>
          JSON.stringify(prev) === JSON.stringify(bots) ? prev : bots,
        );
        setAllTeams((prev) =>
          JSON.stringify(prev) === JSON.stringify(teams) ? prev : teams,
        );
        // /health 现在返回缓存引擎状态（毫秒级），借此让引擎状态保持新鲜
        if (isHarnessReachable(health)) {
          setEngines((prev) =>
            JSON.stringify(prev) === JSON.stringify(health.engines)
              ? prev
              : health.engines,
          );
        }
        const pid = activeProjectIdRef.current;
        // 树形侧栏：同步所有项目的会话缓存
        const loaded = await loadAllSessions(projectList.map((p) => p.id));
        if (cancelled) return;
        const next = pid ? loaded[pid] : undefined;
        if (next) {
          setSessions((prev) =>
            JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
          );
          // 当前会话已被删除（级联删除/其他标签页）时清除选中，避免反复 404。
          if (
            activeSessionIdRef.current &&
            !next.some((s) => s.session.id === activeSessionIdRef.current)
          ) {
            setActiveSessionId(null);
          }
        } else if (!pid || !projectList.some((p) => p.id === pid)) {
          setSessions([]);
          setActiveSessionId(null);
        }
      } catch {
        /* keep last known */
      }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), WORKSPACE_SYNC_MS);
    const kick = () => void sync();
    window.addEventListener("focus", kick);
    const onVisible = () => {
      if (document.visibilityState === "visible") kick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", kick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [connected, loadAllSessions]);

  // ── 选择 ──────────────────────────────────────────────────────────────

  const selectProject = useCallback(
    async (id: string) => {
      setActiveProjectId(id);
      setActiveSessionId(null);
      setError(null);
      try {
        const sess = await loadSessions(id);
        setActiveSessionId(sess[0]?.session.id ?? null);
      } catch {
        setError("加载会话列表失败");
      }
    },
    [loadSessions],
  );

  /**
   * 选中会话：树形侧栏可跨项目选中——目标项目与当前不同时，
   * 先切换 activeProjectId 并让 `sessions` 与目标项目对齐（缓存优先，缺失回源拉取）。
   */
  const selectSession = useCallback(
    async (sessionId: string, projectId?: string) => {
      let pid = projectId;
      if (!pid) {
        for (const [key, list] of Object.entries(sessionsByProject)) {
          if (list.some((s) => s.session.id === sessionId)) {
            pid = key;
            break;
          }
        }
      }
      if (pid && pid !== activeProjectIdRef.current) {
        setActiveProjectId(pid);
        const cached = sessionsByProject[pid];
        if (cached) {
          setSessions(cached);
        } else {
          try {
            await loadSessions(pid);
          } catch {
            /* 保持当前列表，selected 会话可能来自缓存之外 */
          }
        }
      }
      setActiveSessionId(sessionId);
    },
    [sessionsByProject, loadSessions],
  );

  // ── 项目 CRUD ─────────────────────────────────────────────────────────

  const saveProject = useCallback(
    async (draft: ProjectDraft, editingId: string | null) => {
      setError(null);
      try {
        if (editingId) {
          const updated = await patchProject(editingId, {
            name: draft.name.trim(),
            sharedPrompt: draft.sharedPrompt.trim() || undefined,
            cwd: draft.cwd.trim() || undefined,
          });
          setProjects((list) =>
            list.map((p) => (p.id === updated.id ? updated : p)),
          );
          return updated;
        }
        const created = await createProject({
          id: newEntityId("pj"),
          name: draft.name.trim(),
          sharedPrompt: draft.sharedPrompt.trim() || undefined,
          cwd: draft.cwd.trim() || undefined,
        });
        setProjects((list) => [...list, created]);
        await selectProject(created.id);
        return created;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "项目保存失败";
        setError(msg);
        throw err;
      }
    },
    [selectProject],
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      setError(null);
      try {
        // 后端级联：删除项目下全部会话与 transcript 文件（≥1 约束返回 LAST_PROJECT）
        await deleteProjectApi(projectId);
        const list = await refreshProjects();
        if (activeProjectIdRef.current === projectId) {
          const next = list.find((p) => p.id === "work") ?? list[0];
          if (next) {
            setActiveProjectId(next.id);
            try {
              const sess = await loadSessions(next.id);
              setActiveSessionId(sess[0]?.session.id ?? null);
            } catch {
              setSessions([]);
              setActiveSessionId(null);
            }
          } else {
            setActiveProjectId(null);
            setSessions([]);
            setActiveSessionId(null);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "删除项目失败";
        setError(msg);
        throw err;
      }
    },
    [loadSessions, refreshProjects],
  );

  // ── 会话操作 ──────────────────────────────────────────────────────────

  const createSession = useCallback(
    async (input: SessionCreate) => {
      const pid = activeProjectIdRef.current;
      if (!pid) throw new Error("请先选择一个项目");
      setError(null);
      try {
        const meta: SessionMeta = await createSessionApi(pid, input);
        await loadSessions(pid);
        setActiveSessionId(meta.id);
        return meta;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "创建会话失败";
        setError(msg);
        throw err;
      }
    },
    [loadSessions],
  );

  /** 重新拉取当前项目会话（首条消息后服务端自动改标题，立即同步侧栏）。 */
  const refreshSessions = useCallback(async () => {
    const pid = activeProjectIdRef.current;
    if (pid) await loadSessions(pid).catch(() => {});
  }, [loadSessions]);

  /** P1 仅露出重命名（F-SS-01）。 */
  const renameSession = useCallback(async (sessionId: string, name: string) => {
    setError(null);
    try {
      const meta = await patchSessionApi(sessionId, { name: name.trim() });
      setSessions((list) =>
        list.map((s) =>
          s.session.id === meta.id ? { ...s, session: meta } : s,
        ),
      );
      return meta;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "重命名会话失败";
      setError(msg);
      throw err;
    }
  }, []);

  /**
   * 会话 PATCH 统一入口：置顶/归档/会话级 cwd 与附加指令。
   * cwd/extraPrompt 传 null 表示清除该字段（服务端 nullish 约定）。
   */
  const patchSession = useCallback(
    async (sessionId: string, patch: SessionPatch) => {
      setError(null);
      try {
        const meta = await patchSessionApi(sessionId, patch);
        setSessions((list) =>
          list.map((s) =>
            s.session.id === meta.id ? { ...s, session: meta } : s,
          ),
        );
        return meta;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "更新会话失败";
        setError(msg);
        throw err;
      }
    },
    [],
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      setError(null);
      try {
        await deleteSessionApi(sessionId);
        const pid = activeProjectIdRef.current;
        if (pid) await loadSessions(pid);
        if (activeSessionIdRef.current === sessionId) {
          setActiveSessionId(null);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "删除会话失败";
        setError(msg);
        throw err;
      }
    },
    [loadSessions],
  );

  // ── Bot / 小队 CRUD（全局资源，不再挂频道） ────────────────────────────

  const saveBot = useCallback(async (draft: BotDraft) => {
    setError(null);
    try {
      const bot = await createBot({
        id: newEntityId("bot"),
        name: draft.name.trim(),
        engine: draft.engine,
        model: draft.model.trim() || undefined,
        prompt: draft.prompt.trim() || undefined,
        skillIds: draft.skillIds,
        mcpServerIds:
          draft.engine === "deepseek" || draft.engine === "devin" || draft.engine === "opencode" || draft.engine === "kiro" || draft.engine === "grok" || draft.engine === "gemini"
            ? []
            : draft.mcpServerIds,
      });
      await refreshLists();
      return bot;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "创建 Bot 失败";
      setError(msg);
      throw err;
    }
  }, [refreshLists]);

  const updateBot = useCallback(
    async (botId: string, draft: BotDraft) => {
      setError(null);
      try {
        const bot = await updateBotApi(botId, {
          name: draft.name.trim(),
          engine: draft.engine,
          model: draft.model.trim() || null,
          prompt: draft.prompt.trim() || null,
          skillIds: draft.skillIds,
          mcpServerIds:
            draft.engine === "deepseek" || draft.engine === "devin" || draft.engine === "opencode" || draft.engine === "kiro" || draft.engine === "grok" || draft.engine === "gemini"
              ? []
              : draft.mcpServerIds,
        });
        await refreshLists();
        return bot;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "保存 Bot 失败";
        setError(msg);
        throw err;
      }
    },
    [refreshLists],
  );

  const deleteBot = useCallback(
    async (botId: string) => {
      setError(null);
      try {
        // 后端级联：删除引用该 Bot 的所有会话；被小队引用时 409 且无副作用
        await deleteBotApi(botId);
        await refreshLists();
        const pid = activeProjectIdRef.current;
        if (pid) await loadSessions(pid);
        const cur = activeSessionIdRef.current;
        if (cur) {
          const gone = sessions.find(
            (s) =>
              s.session.id === cur &&
              s.session.targetType === "bot" &&
              s.session.targetId === botId,
          );
          if (gone) setActiveSessionId(null);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "删除 Bot 失败";
        setError(msg);
        throw err;
      }
    },
    [loadSessions, refreshLists, sessions],
  );

  const saveTeam = useCallback(
    async (draft: TeamDraft) => {
      setError(null);
      try {
        const team = await createTeam({
          id: newEntityId("team"),
          name: draft.name.trim(),
          captainBotId: draft.captainBotId,
          memberBotIds: draft.memberBotIds,
        });
        await refreshLists();
        return team;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "创建小队失败";
        setError(msg);
        throw err;
      }
    },
    [refreshLists],
  );

  const updateTeam = useCallback(
    async (teamId: string, draft: TeamDraft) => {
      setError(null);
      try {
        const team = await updateTeamApi(teamId, {
          name: draft.name.trim(),
          captainBotId: draft.captainBotId,
          memberBotIds: draft.memberBotIds.filter(
            (id) => id !== draft.captainBotId,
          ),
        });
        await refreshLists();
        return team;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "保存小队失败";
        setError(msg);
        throw err;
      }
    },
    [refreshLists],
  );

  const deleteTeam = useCallback(
    async (teamId: string) => {
      setError(null);
      try {
        // 后端级联：删除引用该小队的所有会话
        await deleteTeamApi(teamId);
        await refreshLists();
        const pid = activeProjectIdRef.current;
        if (pid) await loadSessions(pid);
        const cur = activeSessionIdRef.current;
        if (cur) {
          const gone = sessions.find(
            (s) =>
              s.session.id === cur &&
              s.session.targetType === "team" &&
              s.session.targetId === teamId,
          );
          if (gone) setActiveSessionId(null);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "删除小队失败";
        setError(msg);
        throw err;
      }
    },
    [loadSessions, refreshLists, sessions],
  );

  const refreshEngines = useCallback(async () => {
    try {
      const list = await fetchEnginesStatus();
      setEngines(list);
    } catch {
      /* keep last known */
    }
  }, []);

  const dismissMigration = useCallback(() => setLastMigration(null), []);

  return {
    connected,
    version,
    projects,
    activeProject,
    activeProjectId,
    /** 未归档会话（已按置顶优先排序）。 */
    sessions: visibleSessions,
    /** 树形侧栏缓存：projectId → 全部会话（含归档）。 */
    sessionsByProject,
    /** 已归档会话（供「已归档」折叠区展示）。 */
    archivedSessions,
    activeSession,
    activeSessionId,
    allBots,
    allTeams,
    engines,
    lastMigration,
    dismissMigration,
    selectProject,
    selectSession,
    saveProject,
    deleteProject,
    createSession,
    renameSession,
    refreshSessions,
    patchSession,
    deleteSession,
    saveBot,
    updateBot,
    deleteBot,
    saveTeam,
    updateTeam,
    deleteTeam,
    refreshEngines,
    error,
    setError,
  };
}
