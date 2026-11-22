import { botThreadId } from "@botmaestro/protocol";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  eventsUrl,
  fetchHealth,
  fetchTranscript,
  interruptTurn,
  parseRuntimeEvent,
  postApproval,
  sendMessage,
  type TranscriptLine,
} from "../api.js";

export interface PendingApproval {
  approvalId: string;
  turnId: string;
  kind: string;
  summary: string;
}

export interface ChatItem {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  streaming?: boolean;
}

const CHANNEL_ID = "work";
const BOT_ID = "eng";

function linesToItems(lines: TranscriptLine[]): ChatItem[] {
  const items: ChatItem[] = [];
  const deltaByTurn = new Map<string, string>();

  for (const line of lines) {
    if (line.kind === "message") {
      items.push({
        id: `msg-${items.length}-${line.ts}`,
        role: line.role === "user" ? "user" : "assistant",
        text: line.text,
      });
      continue;
    }
    const ev = line.event;
    if (ev.type === "message.delta") {
      deltaByTurn.set(ev.turnId, (deltaByTurn.get(ev.turnId) ?? "") + ev.delta);
    }
    if (ev.type === "turn.completed" || ev.type === "turn.failed") {
      const text = deltaByTurn.get(ev.turnId) ?? "";
      if (text) {
        items.push({ id: `turn-${ev.turnId}`, role: "assistant", text });
        deltaByTurn.delete(ev.turnId);
      }
    }
  }

  for (const [turnId, text] of deltaByTurn) {
    items.push({ id: `turn-${turnId}`, role: "assistant", text });
  }

  return items;
}

export function useHarnessChat() {
  const threadId = botThreadId(CHANNEL_ID, BOT_ID);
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

  const applyRuntime = useCallback((ev: RuntimeEvent) => {
    if (ev.type === "message.delta") {
      const prev = streamRef.current.get(ev.turnId) ?? "";
      const next = prev + ev.delta;
      streamRef.current.set(ev.turnId, next);
      setItems((list) => {
        const idx = list.findIndex((m) => m.id === `live-${ev.turnId}`);
        const row: ChatItem = {
          id: `live-${ev.turnId}`,
          role: "assistant",
          text: next,
          streaming: true,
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
      const text = streamRef.current.get(ev.turnId) ?? "";
      streamRef.current.delete(ev.turnId);
      setItems((list) => {
        const withoutLive = list.filter((m) => m.id !== `live-${ev.turnId}`);
        if (!text && ev.type === "turn.failed") {
          const fail = ev.type === "turn.failed" ? ev.messageZh : "";
          return [...withoutLive, { id: `turn-${ev.turnId}`, role: "assistant", text: fail }];
        }
        if (text) {
          return [...withoutLive, { id: `turn-${ev.turnId}`, role: "assistant", text }];
        }
        return withoutLive;
      });
      setBusy(false);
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
    if (ev.type === "turn.started") {
      setBusy(true);
      setActiveTurnId(ev.turnId);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const health = await fetchHealth();
        if (cancelled) return;
        setConnected(health.ok);
        setVersion(health.version);
        const lines = await fetchTranscript(threadId);
        if (cancelled) return;
        setItems(linesToItems(lines));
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
      } catch {
        if (!cancelled) {
          setConnected(false);
          setError("无法连接 Harness，请先运行 pnpm dev");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [threadId]);

  useEffect(() => {
    if (!connected) return undefined;
    const url = eventsUrl(CHANNEL_ID, BOT_ID, lastSseId.current);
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
  }, [connected, applyRuntime]);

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
      await sendMessage(CHANNEL_ID, BOT_ID, text);
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "发送失败");
    }
  }, [draft, busy]);

  const decideApproval = useCallback(
    async (decision: "allow_once" | "deny") => {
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

  return {
    channelId: CHANNEL_ID,
    botId: BOT_ID,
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
    activeTurnId,
  };
}