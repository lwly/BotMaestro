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
  type ImageAttachment,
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

const MAX_IMAGES = 6;
const MAX_IMAGE_BASE64 = 6_000_000; // ≈4.5MB 原图

export function fileToImageAttachment(file: File): Promise<ImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      resolve({ mime: file.type || "image/png", base64 });
    };
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

export type { ChatItem };

export function useHarnessChat(channelId: string, contact: ChatContact | null) {
  const threadId = contact
    ? contact.kind === "bot"
      ? botThreadId(channelId, contact.botId)
      : teamThreadId(channelId, contact.teamId)
    : null;
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState("");
  const [items, setItems] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingImages, setPendingImages] = useState<ImageAttachment[]>([]);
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
      if (contact?.kind === "bot" || ev.type === "turn.failed") {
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
  }, [contact]);

  useEffect(() => {
    let cancelled = false;
    // 无选中联系人（频道为空）：只探测 Harness 存活，不拉取会话
    if (!contact || !threadId) {
      void (async () => {
        try {
          const health = await fetchHealth();
          if (!cancelled) setConnected(isHarnessReachable(health));
        } catch {
          if (!cancelled) setConnected(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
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
        if (threadId && !bootstrappedRef.current) {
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
  }, [connected, threadId]);

  useEffect(() => {
    if (!connected || !contact || !threadId) return undefined;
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
    setPendingImages([]);
  }, [channelId, contact]);

  const addImages = useCallback(async (files: Iterable<File>) => {
    const incoming = [...files].filter((f) => f.type.startsWith("image/"));
    if (incoming.length === 0) return;
    setError(null);
    try {
      const converted = await Promise.all(incoming.map(fileToImageAttachment));
      setPendingImages((list) => {
        const ok = converted.filter((a) => a.base64.length <= MAX_IMAGE_BASE64);
        if (ok.length < converted.length) {
          setError("单张图片不能超过约 4.5MB，已跳过超大图片");
        }
        const merged = [...list, ...ok];
        if (merged.length > MAX_IMAGES) {
          setError("最多附带 6 张图片");
          return merged.slice(0, MAX_IMAGES);
        }
        return merged;
      });
    } catch {
      setError("读取图片失败");
    }
  }, []);

  const removeImage = useCallback((index: number) => {
    setPendingImages((list) => list.filter((_, i) => i !== index));
  }, []);

  const submit = useCallback(async () => {
    const text = draft.trim();
    if (!contact || (!text && pendingImages.length === 0) || busy) return;
    setError(null);
    setDraft("");
    const images = pendingImages;
    setPendingImages([]);
    setItems((list) => [
      ...list,
      { id: `local-${Date.now()}`, role: "user", text, images },
    ]);
    setBusy(true);
    try {
      if (contact.kind === "bot") {
        await sendMessage(channelId, contact.botId, text, images);
      } else {
        await sendTeamMessage(channelId, contact.teamId, text, images);
      }
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "发送失败");
    }
  }, [draft, busy, channelId, contact, pendingImages]);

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
    if (busy || !threadId) return;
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
    setError,
    submit,
    pendingApproval,
    decideApproval,
    stop,
    clearSession,
    activeTurnId,
    pendingImages,
    addImages,
    removeImage,
  };
}