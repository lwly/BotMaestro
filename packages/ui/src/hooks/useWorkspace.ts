import type {
  BotMeta,
  Channel,
  ChannelRoster,
  EngineId,
  ProbeResult,
  TeamMeta,
} from "@botmaestro/protocol";
import { useCallback, useEffect, useState } from "react";
import {
  attachBotToChannel,
  attachTeamToChannel,
  createBot,
  createChannel,
  createTeam,
  fetchBots,
  fetchChannels,
  fetchEnginesStatus,
  fetchHealth,
  fetchRoster,
  fetchTeams,
  patchChannel,
} from "../api.js";
import { newEntityId } from "../util/ids.js";
import {
  HEALTH_RECONNECT_MS,
  isHarnessReachable,
} from "../util/health-poll.js";
import type { ChatContact } from "./useHarnessChat.js";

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
  const [contact, setContact] = useState<ChatContact>({
    kind: "bot",
    botId: "eng",
  });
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

  const pickDefaultContact = useCallback((r: ChannelRoster): ChatContact => {
    if (r.teams[0]) return { kind: "team", teamId: r.teams[0].team.id };
    if (r.bots[0]) return { kind: "bot", botId: r.bots[0].bot.id };
    return { kind: "bot", botId: "eng" };
  }, []);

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
        await refreshLists();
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
        setConnected(true);
        setError(null);
      } catch {
        /* stay disconnected */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), HEALTH_RECONNECT_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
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

  const activeTeam: TeamMeta | undefined =
    contact.kind === "team"
      ? roster?.teams.find((t) => t.team.id === contact.teamId)?.team
      : undefined;

  const activeBot: BotMeta | undefined =
    contact.kind === "bot"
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
    saveTeam,
    refreshEngines,
    error,
    setError,
  };
}
