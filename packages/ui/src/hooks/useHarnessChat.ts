import { botThreadId, teamThreadId } from "@botmaestro/protocol";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  eventsUrl,
  fetchHealth,
  fetchTranscript,
  interruptTurn,
  parseRuntimeEvent,
  postApproval,
  clearTranscript,
  sendMessage,
  sendTeamMessage,
  teamEventsUrl,
} from "../api.js";
import {
  finalizedTurnIdsFromLines,
  linesToItems,
  shouldSkipReplayedRuntime,
  type ChatItem,
} from "../chat-items.js";
import {
  HEALTH_RECONNECT_MS,
  isHarnessReachable,
} from "../util/health-poll.js";

export type ChatContact =
  | { kind: "bot"; botId: string }
  | { kind: "team"; teamId: string };

export interface PendingApproval {
  approvalId: string;
  turnId: string;
  kind: string;
  summary: string;
}

export type { ChatItem };

export function useHarnessChat(channelId: string, contact: ChatContact) {
  const threadId =
    contact.kind === "bot"
      ? botThreadId(channelId, contact.botId)
      : teamThreadId(channelId, contact.teamId);
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState("");
  const [items, setItems] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(
    null,
  );
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const streamRef = useRef(new Map<string, string>());
  const lastSseId = useRef<string | undefined>(undefined);
  const finalizedTurnIds = useRef(new Set<string>());
  /** True after a successful transcript snapshot for the current contact. */
  const bootstrappedRef = useRef(false);

  const applyRuntime = useCallback((ev: RuntimeEvent) => {
    if (shouldSkipReplayedRuntime(ev, finalizedTurnIds.current)) return;

    if (ev.type === "message.delta") {
      const prev = streamRef.current.get(ev.turnId) ?? "";
      const next = prev + ev.delta;
      streamRef.current.set(ev.turnId, next);
      setItems((list) => {
        const liveId = ev.memberBotId
          ? `live-${ev.turnId}-${ev.memberBotId}`
          : `live-${ev.turnId}`;
        const idx = list.findIndex((m) => m.id === liveId);
        const row: ChatItem = {
          id: liveId,
          role: "assistant",
          text: next,
          streaming: true,
          memberBotId: ev.memberBotId,
        };
        if (idx >= 0) {
          const copy = [...list];
          copy[idx] = row;
          return copy;
        }
        return [...list, row];
      });
    }
    if (ev.type === "turn.completed" || ev.type === "turn.failed") {
      finalizedTurnIds.current.add(ev.turnId);
      const text = streamRef.current.get(ev.turnId) ?? "";
      streamRef.current.delete(ev.turnId);
      setItems((list) => {
        const withoutLive = list.filter(
          (m) =>
            m.id !== `live-${ev.turnId}` &&
            !m.id.startsWith(`live-${ev.turnId}-`),
        );
        if (!text && ev.type === "turn.failed") {
          const fail = ev.type === "turn.failed" ? ev.messageZh : "";
          return [...withoutLive, { id: `turn-${ev.turnId}`, role: "assistant", text: fail }];
        }
        if (text) {
          return [...withoutLive, { id: `turn-${ev.turnId}`, role: "assistant", text }];
        }
        return withoutLive;
      });
      if (contact.kind === "bot" || ev.type === "turn.failed") {
        setBusy(false);
      }
      setActiveTurnId(null);
    }
    if (ev.type === "approval.required") {
      const payload = ev.payload as { cmd?: string };
      setPendingApproval({
        approvalId: ev.approvalId,
        turnId: ev.turnId,
        kind: ev.kind,
        summary: payload.cmd ?? JSON.stringify(ev.payload),
      });
    }
    if (ev.type === "approval.resolved") {
      setPendingApproval(null);
    }
    if (ev.type === "engine.unavailable") {
      setItems((list) => [
        ...list,
        {
          id: `unavailable-${ev.turnId ?? ev.engine}-${Date.now()}`,
          role: "system",
          text: ev.reason,
          eventKind: ev.type,
        },
      ]);
      setBusy(false);
      setActiveTurnId(null);
      setError(ev.reason);
    }
    if (ev.type === "team.member.assigned") {
      setItems((list) => [
        ...list,
        {
          id: `assign-${ev.memberBotId}-${ev.turnId}`,
          role: "system",
          text: `队长分派 → ${ev.memberBotId}：${ev.brief}`,
          eventKind: ev.type,
        },
      ]);
    }
    if (ev.type === "team.orchestration.completed") {
      setItems((list) => [
        ...list,
        {
          id: `orch-done-${ev.turnId}`,
          role: "system",
          text: "小队本轮协调结束",
          eventKind: ev.type,
        },
      ]);
      setBusy(false);
    }
    if (ev.type === "turn.started") {
      setBusy(true);
      setActiveTurnId(ev.turnId);
    }
  }, [contact.kind]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const health = await fetchHealth();
        if (cancelled) return;
        setConnected(isHarnessReachable(health));
        setVersion(health.version);
        if (!isHarnessReachable(health)) {
          setError("无法连接 Harness，请先运行 pnpm dev");
          return;
        }
        const lines = await fetchTranscript(threadId);
        if (cancelled) return;
        setItems(linesToItems(lines));
        finalizedTurnIds.current = finalizedTurnIdsFromLines(lines);
        for (const line of lines) {
          if (line.kind === "runtime") {
            const id = Number.parseInt(line.sseId, 10);
            const last = lastSseId.current
              ? Number.parseInt(lastSseId.current, 10)
              : 0;
            if (Number.isFinite(id) && id > last) {
              lastSseId.current = line.sseId;
            }
          }
        }
        bootstrappedRef.current = true;
        setError(null);
      } catch {
        if (!cancelled) {
          bootstrappedRef.current = false;
          setConnected(false);
          setError("无法连接 Harness，请先运行 pnpm dev");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [threadId, channelId, contact]);

  /** When down, poll /health until up again, then re-open SSE with Last-Event-ID. */
  useEffect(() => {
    if (connected) return undefined;
    let cancelled = false;
    const tick = async () => {
      try {
        const health = await fetchHealth();
        if (cancelled || !isHarnessReachable(health)) return;
        setVersion(health.version);
        if (!bootstrappedRef.current) {
          const lines = await fetchTranscript(threadId);
          if (cancelled) return;
          setItems(linesToItems(lines));
          finalizedTurnIds.current = finalizedTurnIdsFromLines(lines);
          for (const line of lines) {
            if (line.kind === "runtime") {
              const id = Number.parseInt(line.sseId, 10);
              const last = lastSseId.current
                ? Number.parseInt(lastSseId.current, 10)
                : 0;
              if (Number.isFinite(id) && id > last) {
                lastSseId.current = line.sseId;
              }
            }
          }
          bootstrappedRef.current = true;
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
  }, [connected, threadId]);

  useEffect(() => {
    if (!connected) return undefined;
    const url =
      contact.kind === "bot"
        ? eventsUrl(channelId, contact.botId, lastSseId.current)
        : teamEventsUrl(channelId, contact.teamId, lastSseId.current);
    const es = new EventSource(url);

    es.addEventListener("runtime", (e) => {
      const msg = e as MessageEvent<string>;
      if (e.lastEventId) lastSseId.current = e.lastEventId;
      try {
        applyRuntime(parseRuntimeEvent(msg.data));
      } catch {
        /* ignore malformed */
      }
    });

    es.onerror = () => {
      setConnected(false);
    };

    return () => es.close();
  }, [connected, applyRuntime, channelId, contact]);

  useEffect(() => {
    setItems([]);
    streamRef.current.clear();
    finalizedTurnIds.current.clear();
    lastSseId.current = undefined;
    bootstrappedRef.current = false;
    setPendingApproval(null);
    setActiveTurnId(null);
    setBusy(false);
  }, [channelId, contact]);

  const submit = useCallback(async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setError(null);
    setDraft("");
    setItems((list) => [
      ...list,
      { id: `local-${Date.now()}`, role: "user", text },
    ]);
    setBusy(true);
    try {
      if (contact.kind === "bot") {
        await sendMessage(channelId, contact.botId, text);
      } else {
        await sendTeamMessage(channelId, contact.teamId, text);
      }
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "发送失败");
    }
  }, [draft, busy, channelId, contact]);

  const decideApproval = useCallback(
    async (decision: "allow_once" | "allow_dir" | "deny") => {
      if (!pendingApproval) return;
      setError(null);
      try {
        await postApproval(pendingApproval.approvalId, decision);
      } catch (err) {
        setError(err instanceof Error ? err.message : "审批失败");
      }
    },
    [pendingApproval],
  );

  const stop = useCallback(async () => {
    if (!activeTurnId) return;
    setError(null);
    try {
      await interruptTurn(activeTurnId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "停止失败");
    }
  }, [activeTurnId]);

  const clearSession = useCallback(async () => {
    if (busy) return;
    setError(null);
    try {
      await clearTranscript(threadId);
      setItems([]);
      streamRef.current.clear();
      finalizedTurnIds.current.clear();
      lastSseId.current = undefined;
    } catch (err) {
      setError(err instanceof Error ? err.message : "清空失败");
    }
  }, [busy, threadId]);

  return {
    threadId,
    connected,
    version,
    items,
    draft,
    setDraft,
    busy,
    error,
    submit,
    pendingApproval,
    decideApproval,
    stop,
    clearSession,
    activeTurnId,
  };
}