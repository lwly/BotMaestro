import type { RuntimeEvent } from "@botmaestro/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearTranscript,
  fetchHealth,
  fetchTranscript,
  interruptTurn,
  parseRuntimeEvent,
  postApproval,
  sendMessage,
  ensureApiToken,
  sessionEventsUrl,
  type ImageAttachment,
} from "../api.js";
import {
  finalizedTurnIdsFromLines,
  linesToItems,
  shouldSkipReplayedRuntime,
  upsertToolStep,
  type ChatItem,
  type ToolStep,
} from "../chat-items.js";
import {
  HEALTH_RECONNECT_MS,
  isHarnessReachable,
} from "../util/health-poll.js";

export interface PendingApproval {
  approvalId: string;
  turnId: string;
  kind: string;
  summary: string;
  /** 纯前端计时字段：收到 approval.required 的本机时间戳（不进协议/持久化）。 */
  receivedAt: number;
}

/** 审批超时窗口（V7 P0-5）：2 分钟，到期由 App.tsx 触发既有 deny RPC。 */
export const APPROVAL_MS = 120_000;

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

export function useHarnessChat(sessionId: string | null, isTeamSession: boolean) {
  // threadId ≡ sessionId（服务端生成时即无冒号）
  const threadId = sessionId;
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState("");
  const [items, setItems] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingImages, setPendingImages] = useState<ImageAttachment[]>([]);
  const [skillIds, setSkillIds] = useState<string[]>([]);
  const [mcpServerIds, setMcpServerIds] = useState<string[]>([]);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(
    null,
  );
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  /** busy 期间「思考中」已等待秒数（逐秒跳动）。 */
  const [thinkingSeconds, setThinkingSeconds] = useState(0);
  const streamRef = useRef(new Map<string, string>());
  /** 进行中 turn 的工具步骤（tool.invoked 按 stepKey 归并）。 */
  const stepsRef = useRef(new Map<string, ToolStep[]>());
  /** 进行中 turn 的开始时间（live 气泡时间戳，finalize 后回填到正式气泡）。 */
  const liveTsRef = useRef(new Map<string, string>());
  const lastSseId = useRef<string | undefined>(undefined);
  const finalizedTurnIds = useRef(new Set<string>());
  /** True after a successful transcript snapshot for the current session. */
  const bootstrappedRef = useRef(false);
  /** 审批防重入：同一 approvalId 只允许发一次裁决（用户点击与超时 deny 竞态）。 */
  const decidedApprovalIds = useRef(new Set<string>());

  const applyRuntime = useCallback((ev: RuntimeEvent) => {
    if (shouldSkipReplayedRuntime(ev, finalizedTurnIds.current)) return;

    if (ev.type === "message.delta") {
      const prev = streamRef.current.get(ev.turnId) ?? "";
      const next = prev + ev.delta;
      streamRef.current.set(ev.turnId, next);
      let liveTs = liveTsRef.current.get(ev.turnId);
      if (!liveTs) {
        liveTs = ev.ts ?? new Date().toISOString();
        liveTsRef.current.set(ev.turnId, liveTs);
      }
      setItems((list) => {
        const liveId = ev.memberBotId
          ? `live-${ev.turnId}-${ev.memberBotId}`
          : `live-${ev.turnId}`;
        const idx = list.findIndex((m) => m.id === liveId);
        const liveSteps = stepsRef.current.get(ev.turnId);
        const row: ChatItem = {
          id: liveId,
          role: "assistant",
          text: next,
          streaming: true,
          memberBotId: ev.memberBotId,
          ts: liveTs,
          ...(liveSteps && liveSteps.length > 0 ? { steps: liveSteps } : {}),
        };
        if (idx >= 0) {
          const copy = [...list];
          copy[idx] = row;
          return copy;
        }
        return [...list, row];
      });
    }
    if (ev.type === "tool.invoked") {
      const steps = upsertToolStep(stepsRef.current.get(ev.turnId) ?? [], ev);
      stepsRef.current.set(ev.turnId, steps);
      // 已有 live 气泡时把步骤同步上去（队长/成员 live 项都以 live-<turnId> 开头；
      // 不存在则等 message.delta 建立时再挂）
      setItems((list) =>
        list.map((m) =>
          m.id === `live-${ev.turnId}` || m.id.startsWith(`live-${ev.turnId}-`)
            ? { ...m, steps }
            : m,
        ),
      );
    }
    if (ev.type === "turn.completed" || ev.type === "turn.failed") {
      finalizedTurnIds.current.add(ev.turnId);
      const text = streamRef.current.get(ev.turnId) ?? "";
      streamRef.current.delete(ev.turnId);
      const steps = stepsRef.current.get(ev.turnId);
      stepsRef.current.delete(ev.turnId);
      const turnTs = ev.ts ?? liveTsRef.current.get(ev.turnId);
      liveTsRef.current.delete(ev.turnId);
      setItems((list) => {
        const withoutLive = list.filter(
          (m) =>
            m.id !== `live-${ev.turnId}` &&
            !m.id.startsWith(`live-${ev.turnId}-`),
        );
        if (!text && ev.type === "turn.failed") {
          const fail = ev.type === "turn.failed" ? ev.messageZh : "";
          return [
            ...withoutLive,
            {
              id: `turn-${ev.turnId}`,
              role: "assistant",
              text: fail,
              ts: turnTs,
              ...(steps && steps.length > 0 ? { steps } : {}),
            },
          ];
        }
        if (text) {
          return [
            ...withoutLive,
            {
              id: `turn-${ev.turnId}`,
              role: "assistant",
              text,
              ts: turnTs,
              ...(steps && steps.length > 0 ? { steps } : {}),
            },
          ];
        }
        return withoutLive;
      });
      // 小队会话要等 orchestration.completed 才结束 busy（成员串行回报）；
      // Bot 会话单个 turn.completed 即结束。
      if (!isTeamSession || ev.type === "turn.failed") {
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
        receivedAt: Date.now(),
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
    if (ev.type === "system.note") {
      setItems((list) => [
        ...list,
        {
          id: `note-${ev.turnId}-${list.length}`,
          role: "system",
          text: ev.text,
          eventKind: ev.type,
        },
      ]);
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
  }, [isTeamSession]);

  useEffect(() => {
    let cancelled = false;
    // 无选中会话：只探测 Harness 存活，不拉取 transcript
    if (!sessionId || !threadId) {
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
  }, [sessionId, threadId]);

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
    if (!connected || !sessionId || !threadId) return undefined;
    let es: EventSource | undefined;
    let cancelled = false;
    void ensureApiToken().then(() => {
      if (cancelled) return;
      es = new EventSource(sessionEventsUrl(sessionId, lastSseId.current));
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
    });

    return () => {
      cancelled = true;
      es?.close();
    };
  }, [connected, applyRuntime, sessionId, threadId]);

  useEffect(() => {
    setItems([]);
    streamRef.current.clear();
    stepsRef.current.clear();
    liveTsRef.current.clear();
    finalizedTurnIds.current.clear();
    lastSseId.current = undefined;
    bootstrappedRef.current = false;
    setPendingApproval(null);
    setActiveTurnId(null);
    setBusy(false);
    setPendingImages([]);
    setSkillIds([]);
    setMcpServerIds([]);
  }, [sessionId, threadId]);

  useEffect(() => {
    if (!busy) {
      setThinkingSeconds(0);
      return undefined;
    }
    const started = Date.now();
    setThinkingSeconds(0);
    const timer = window.setInterval(() => {
      setThinkingSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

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
    if (!sessionId || (!text && pendingImages.length === 0) || busy) return;
    setError(null);
    setDraft("");
    const images = pendingImages;
    const skills = skillIds;
    const mcps = mcpServerIds;
    setPendingImages([]);
    setSkillIds([]);
    setMcpServerIds([]);
    setItems((list) => [
      ...list,
      {
        id: `local-${Date.now()}`,
        role: "user",
        text,
        images,
        ts: new Date().toISOString(),
      },
    ]);
    setBusy(true);
    try {
      // Bot 与小队统一入口：POST /sessions/:sessionId/messages
      await sendMessage(sessionId, text, images, {
        skillIds: skills,
        mcpServerIds: mcps,
      });
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "发送失败");
    }
  }, [draft, busy, sessionId, pendingImages, skillIds, mcpServerIds]);

  const decideApproval = useCallback(
    async (decision: "allow_once" | "allow_dir" | "deny") => {
      const pa = pendingApproval;
      if (!pa || decidedApprovalIds.current.has(pa.approvalId)) return;
      // 防重入守卫（V7 P0-5）：同一审批只发一次裁决 RPC（用户点击与
      // 超时 deny 竞态互斥）；守卫集不随会话切换清理，审批生命周期内恒有效。
      decidedApprovalIds.current.add(pa.approvalId);
      setError(null);
      try {
        await postApproval(pa.approvalId, decision);
      } catch (err) {
        // RPC 失败（网络错误等）→ 释放守卫，允许重试或超时 deny 接管；
        // 否则该 approvalId 会被永久锁死（重试与超时路径双双被拦）。
        decidedApprovalIds.current.delete(pa.approvalId);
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
      stepsRef.current.clear();
      liveTsRef.current.clear();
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
    thinkingSeconds,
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
    skillIds,
    setSkillIds,
    mcpServerIds,
    setMcpServerIds,
  };
}
