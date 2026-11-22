import type { Channel, ChannelRoster, TeamMeta, BotMeta } from "@botmaestro/protocol";
import { useCallback, useEffect, useState } from "react";
import { fetchChannels, fetchHealth, fetchRoster } from "../api.js";
import type { ChatContact } from "./useHarnessChat.js";

export function useWorkspace() {
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState("");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelId, setChannelId] = useState<string>("work");
  const [roster, setRoster] = useState<ChannelRoster | null>(null);
  const [contact, setContact] = useState<ChatContact>({
    kind: "bot",
    botId: "eng",
  });
  const [error, setError] = useState<string | null>(null);

  const refreshRoster = useCallback(async (cid: string) => {
    const r = await fetchRoster(cid);
    setRoster(r);
    return r;
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const health = await fetchHealth();
        setConnected(health.ok);
        setVersion(health.version);
        const list = await fetchChannels();
        setChannels(list);
        const initial = list.find((c) => c.id === "work") ?? list[0];
        if (initial) {
          setChannelId(initial.id);
          const r = await fetchRoster(initial.id);
          setRoster(r);
          setContact({ kind: "bot", botId: r.bots[0]?.bot.id ?? "eng" });
        }
      } catch {
        setConnected(false);
        setError("无法连接 Harness");
      }
    })();
  }, []);

  const selectChannel = useCallback(
    async (id: string) => {
      setChannelId(id);
      try {
        const r = await refreshRoster(id);
        setContact({ kind: "bot", botId: r.bots[0]?.bot.id ?? "eng" });
      } catch {
        setError("加载 roster 失败");
      }
    },
    [refreshRoster],
  );

  const selectBot = useCallback((botId: string) => {
    setContact({ kind: "bot", botId });
  }, []);

  const selectTeam = useCallback((teamId: string) => {
    setContact({ kind: "team", teamId });
  }, []);

  const activeTeam: TeamMeta | undefined =
    contact.kind === "team"
      ? roster?.teams.find((t) => t.team.id === contact.teamId)?.team
      : undefined;

  const activeBot: BotMeta | undefined =
    contact.kind === "bot"
      ? roster?.bots.find((b) => b.bot.id === contact.botId)?.bot
      : roster?.bots.find((b) => b.bot.id === activeTeam?.captainBotId)?.bot;

  return {
    connected,
    version,
    channels,
    channelId,
    roster,
    contact,
    selectChannel,
    selectBot,
    selectTeam,
    activeBot,
    activeTeam,
    error,
  };
}