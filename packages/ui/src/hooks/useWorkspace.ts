import type {
  BotMeta,
  Channel,
  ChannelRoster,
  EngineId,
  ProbeResult,
  TeamMeta,
} from "@botmaestro/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  attachBotToChannel,
  attachTeamToChannel,
  createBot,
  createChannel,
  createTeam,
  deleteBot as deleteBotApi,
  deleteTeam as deleteTeamApi,
  fetchBots,
  fetchChannels,
  fetchEnginesStatus,
  fetchHealth,
  fetchRoster,
  fetchTeams,
  patchChannel,
  updateBot as updateBotApi,
  updateTeam as updateTeamApi,
} from "../api.js";
import { newEntityId } from "../util/ids.js";
import {
  HEALTH_RECONNECT_MS,
  isHarnessReachable,
} from "../util/health-poll.js";
import type { ChatContact } from "./useHarnessChat.js";

/** roster/频道列表定时同步间隔 */
const ROSTER_SYNC_MS = 5_000;

export type ChannelDraft = {
  name: string;
  sharedPrompt: string;
  cwd: string;
  botIds: string[];
  teamIds: string[];
};

export type BotDraft = {
  name: string;
  engine: EngineId;
  model: string;
  prompt: string;
};

export type TeamDraft = {
  name: string;
  captainBotId: string;
  memberBotIds: string[];
};

export function useWorkspace() {
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState("");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelId, setChannelId] = useState<string>("work");
  const [roster, setRoster] = useState<ChannelRoster | null>(null);
  const [allBots, setAllBots] = useState<BotMeta[]>([]);
  const [allTeams, setAllTeams] = useState<TeamMeta[]>([]);
  const [engines, setEngines] = useState<ProbeResult[]>([]);
  const [contact, setContact] = useState<ChatContact | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const refreshRoster = useCallback(async (cid: string) => {
    const r = await fetchRoster(cid);
    setRoster(r);
    return r;
  }, []);

  const pickDefaultContact = useCallback(
    (r: ChannelRoster): ChatContact | null => {
      if (r.teams[0]) return { kind: "team", teamId: r.teams[0].team.id };
      if (r.bots[0]) return { kind: "bot", botId: r.bots[0].bot.id };
      // 频道为空时无联系人，不再硬编码回落到某个不存在的 Bot
      return null;
    },
    [],
  );

  useEffect(() => {
    void (async () => {
      try {
        const health = await fetchHealth();
        setConnected(isHarnessReachable(health));
        setVersion(health.version);
        setEngines(health.engines);
        if (!isHarnessReachable(health)) {
          setError("无法连接 Harness");
          return;
        }
        const list = await fetchChannels();
        setChannels(list);
        await refreshLists();
        const initial = list.find((c) => c.id === "work") ?? list[0];
        if (initial) {
          setChannelId(initial.id);
          const r = await fetchRoster(initial.id);
          setRoster(r);
          setContact(pickDefaultContact(r));
        }
        setError(null);
      } catch {
        setConnected(false);
        setError("无法连接 Harness");
      }
    })();
  }, [pickDefaultContact, refreshLists]);

  useEffect(() => {
    if (connected) return undefined;
    let cancelled = false;
    const tick = async () => {
      try {
        const health = await fetchHealth();
        if (cancelled || !isHarnessReachable(health)) return;
        setVersion(health.version);
        setEngines(health.engines);
        const list = await fetchChannels();
        if (cancelled) return;
        setChannels(list);
        const initial =
          list.find((c) => c.id === channelId) ??
          list.find((c) => c.id === "work") ??
          list[0];
        if (initial) {
          setChannelId(initial.id);
          const r = await fetchRoster(initial.id);
          if (cancelled) return;
          setRoster(r);
          setContact(pickDefaultContact(r));
        }
        // 先恢复连接状态，慢的列表/引擎深探测放后台，不阻塞横幅消失。
        setConnected(true);
        setError(null);
        void refreshLists().catch(() => undefined);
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
  }, [
    connected,
    channelId,
    pickDefaultContact,
    refreshLists,
  ]);

  const selectChannel = useCallback(
    async (id: string) => {
      setChannelId(id);
      setError(null);
      try {
        const r = await refreshRoster(id);
        setContact(pickDefaultContact(r));
      } catch {
        setError("加载 roster 失败");
      }
    },
    [pickDefaultContact, refreshRoster],
  );

  const selectBot = useCallback((botId: string) => {
    setContact({ kind: "bot", botId });
  }, []);

  // 定时同步频道与花名册：编辑/删除（含其他标签页或命令行的改动）后界面自动刷新。
  const contactRef = useRef(contact);
  contactRef.current = contact;
  useEffect(() => {
    if (!connected) return undefined;
    let cancelled = false;
    const sync = async () => {
      try {
        const list = await fetchChannels();
        if (cancelled) return;
        setChannels((prev) =>
          JSON.stringify(prev) === JSON.stringify(list) ? prev : list,
        );
        const r = await fetchRoster(channelId);
        if (cancelled) return;
        setRoster((prev) =>
          JSON.stringify(prev) === JSON.stringify(r) ? prev : r,
        );
        // 当前联系人已不在频道 roster（被移出/删除）时回落到默认选择；
        // roster 为空（长度为 0）也要清除，否则会保持一个失效联系人反复打 404。
        const cur = contactRef.current;
        if (
          (cur?.kind === "bot" && !r.bots.some((b) => b.bot.id === cur.botId)) ||
          (cur?.kind === "team" && !r.teams.some((t) => t.team.id === cur.teamId))
        ) {
          setContact(pickDefaultContact(r));
        }
        // 轻量同步全局列表（不碰引擎深探测，避免慢请求堆积）；
        // 仅在内容变化时 setState，避免引用变化触发依赖 allBots 的表单被重置。
        const [bots, teams, health] = await Promise.all([
          fetchBots(),
          fetchTeams(),
          fetchHealth(),
        ]);
        if (cancelled) return;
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
      } catch {
        /* keep last known */
      }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), ROSTER_SYNC_MS);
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
  }, [channelId, connected, pickDefaultContact]);

  const selectTeam = useCallback((teamId: string) => {
    setContact({ kind: "team", teamId });
  }, []);

  const refreshEngines = useCallback(async () => {
    try {
      const list = await fetchEnginesStatus();
      setEngines(list);
    } catch {
      /* keep last known */
    }
  }, []);

  const saveChannel = useCallback(
    async (draft: ChannelDraft, editingId: string | null) => {
      setError(null);
      try {
        if (editingId) {
          const updated = await patchChannel(editingId, {
            name: draft.name.trim(),
            sharedPrompt: draft.sharedPrompt.trim() || undefined,
            cwd: draft.cwd.trim() || undefined,
            botIds: draft.botIds,
            teamIds: draft.teamIds,
          });
          setChannels((list) =>
            list.map((c) => (c.id === updated.id ? updated : c)),
          );
          await refreshRoster(updated.id);
          await refreshLists();
          return updated;
        }
        const created = await createChannel({
          id: newEntityId("ch"),
          name: draft.name.trim(),
          sharedPrompt: draft.sharedPrompt.trim() || undefined,
          cwd: draft.cwd.trim() || undefined,
          botIds: draft.botIds,
          teamIds: draft.teamIds,
        });
        setChannels((list) => [...list, created]);
        await refreshLists();
        await selectChannel(created.id);
        return created;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "频道保存失败";
        setError(msg);
        throw err;
      }
    },
    [refreshLists, refreshRoster, selectChannel],
  );

  const saveBot = useCallback(
    async (draft: BotDraft) => {
      setError(null);
      try {
        const bot = await createBot({
          id: newEntityId("bot"),
          name: draft.name.trim(),
          engine: draft.engine,
          model: draft.model.trim() || undefined,
          prompt: draft.prompt.trim() || undefined,
        });
        await attachBotToChannel(channelId, bot.id);
        await refreshLists();
        const r = await refreshRoster(channelId);
        setChannels((list) =>
          list.map((c) =>
            c.id === channelId ? { ...c, botIds: r.channel.botIds } : c,
          ),
        );
        setContact({ kind: "bot", botId: bot.id });
        return bot;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "创建 Bot 失败";
        setError(msg);
        throw err;
      }
    },
    [channelId, refreshLists, refreshRoster],
  );

  const updateBot = useCallback(
    async (botId: string, draft: BotDraft) => {
      setError(null);
      try {
        const bot = await updateBotApi(botId, {
          name: draft.name.trim(),
          engine: draft.engine,
          model: draft.model.trim() || null,
          prompt: draft.prompt.trim() || null,
        });
        await refreshLists();
        await refreshRoster(channelId);
        return bot;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "保存 Bot 失败";
        setError(msg);
        throw err;
      }
    },
    [channelId, refreshLists, refreshRoster],
  );

  const deleteBot = useCallback(
    async (botId: string) => {
      setError(null);
      try {
        // 后端级联：校验通过后自动移出所有频道并删除；被小队引用时 409 且无副作用
        await deleteBotApi(botId);
        await refreshLists();
        const r = await refreshRoster(channelId);
        setChannels((list) =>
          list.map((c) =>
            c.id === channelId ? { ...c, botIds: r.channel.botIds } : c,
          ),
        );
        // 删除的是当前联系人时回落到默认选择
        if (contact?.kind === "bot" && contact.botId === botId) {
          setContact(pickDefaultContact(r));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "删除 Bot 失败";
        setError(msg);
        throw err;
      }
    },
    [channelId, contact, pickDefaultContact, refreshLists, refreshRoster],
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
        await attachTeamToChannel(channelId, team.id);
        await refreshLists();
        const r = await refreshRoster(channelId);
        setChannels((list) =>
          list.map((c) =>
            c.id === channelId ? { ...c, teamIds: r.channel.teamIds } : c,
          ),
        );
        setContact({ kind: "team", teamId: team.id });
        return team;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "创建小队失败";
        setError(msg);
        throw err;
      }
    },
    [channelId, refreshLists, refreshRoster],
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
        await refreshRoster(channelId);
        return team;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "保存小队失败";
        setError(msg);
        throw err;
      }
    },
    [channelId, refreshLists, refreshRoster],
  );

  const deleteTeam = useCallback(
    async (teamId: string) => {
      setError(null);
      try {
        // 后端级联：自动移出所有频道并删除
        await deleteTeamApi(teamId);
        await refreshLists();
        const r = await refreshRoster(channelId);
        setChannels((list) =>
          list.map((c) =>
            c.id === channelId ? { ...c, teamIds: r.channel.teamIds } : c,
          ),
        );
        // 删除的是当前联系人时回落到默认选择
        if (contact?.kind === "team" && contact.teamId === teamId) {
          setContact(pickDefaultContact(r));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "删除小队失败";
        setError(msg);
        throw err;
      }
    },
    [channelId, contact, pickDefaultContact, refreshLists, refreshRoster],
  );

  const activeTeam: TeamMeta | undefined =
    contact?.kind === "team"
      ? roster?.teams.find((t) => t.team.id === contact.teamId)?.team
      : undefined;

  const activeBot: BotMeta | undefined =
    contact?.kind === "bot"
      ? roster?.bots.find((b) => b.bot.id === contact.botId)?.bot
      : roster?.bots.find((b) => b.bot.id === activeTeam?.captainBotId)?.bot ??
        allBots.find((b) => b.id === activeTeam?.captainBotId);

  return {
    connected,
    version,
    channels,
    channelId,
    roster,
    allBots,
    allTeams,
    engines,
    contact,
    selectChannel,
    selectBot,
    selectTeam,
    activeBot,
    activeTeam,
    saveChannel,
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
