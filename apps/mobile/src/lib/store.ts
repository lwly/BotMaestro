import { create } from "zustand";
import type {
  BotMeta,
  Project,
  RuntimeEvent,
  SessionSummary,
  TeamMeta,
} from "@botmaestro/protocol";
import type { HistoryLine } from "@botmaestro/protocol";

/**
 * 手机端全局状态（zustand）：
 * - 连接三态 + 当前绑定设备；
 * - 项目/会话列表（bootstrap）；
 * - per-session 消息流（ChatItem[]）+ 流式缓冲；
 * - 未读角标；按 sseId 水位去重（不丢不重，TECH §8.3）。
 */

export type ConnectionStatus = "online" | "reconnecting" | "offline";

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  online: boolean;
}

export type ChatItem =
  | { key: string; kind: "user"; text: string; ts: string }
  | {
      key: string;
      kind: "assistant";
      turnId: string;
      text: string;
      streaming: boolean;
      failedMessage: string | null;
    }
  | {
      key: string;
      kind: "tool";
      turnId: string;
      toolName: string;
      summary: string;
      failed: boolean;
    }
  | {
      key: string;
      kind: "approval";
      approvalId: string;
      turnId: string;
      payload: Record<string, unknown>;
      status: "pending" | "allowed" | "denied";
    };

interface MobileState {
  connection: ConnectionStatus;
  device: DeviceInfo | null;
  unauthorized: boolean;
  projects: Project[];
  sessions: SessionSummary[];
  /** 目标对象清单（新建会话选 Bot/小队用）。 */
  bots: BotMeta[];
  teams: TeamMeta[];
  messages: Record<string, ChatItem[]>;
  unread: Record<string, number>;
  /** per-session 已收到的最大 sseId（补发去重游标）。 */
  sseWatermark: Record<string, string>;
  activeSessionId: string | null;
  /** 正在生成的 turnId per session（输入区置灰用）。 */
  activeTurns: Record<string, string>;
  /** 已计过未读的 turn（L3：未读按 turn 维度去重）。 */
  __seenTurns: Record<string, boolean>;

  setConnection: (s: ConnectionStatus) => void;
  setDevice: (d: DeviceInfo | null) => void;
  setUnauthorized: () => void;
  setActiveSession: (sessionId: string | null) => void;
  applyBootstrap: (payload: {
    projects: Project[];
    sessions: SessionSummary[];
    bots?: BotMeta[];
    teams?: TeamMeta[];
  }) => void;
  applyHistory: (sessionId: string, lines: HistoryLine[]) => void;
  applyRuntime: (sessionId: string, sseId: string, event: RuntimeEvent) => void;
  applyPresence: (deviceId: string, deviceName: string, online: boolean) => void;
  markSent: (sessionId: string, text: string) => void;
  markBusyTurn: (sessionId: string, turnId: string | null) => void;
  resetSessions: () => void;
}

/** 用户消息的本地 key（无服务端 id，用时间戳）。 */
let userSeq = 0;

export const useMobileStore = create<MobileState>((set, get) => ({
  connection: "offline",
  device: null,
  unauthorized: false,
  projects: [],
  sessions: [],
  bots: [],
  teams: [],
  messages: {},
  unread: {},
  sseWatermark: {},
  activeSessionId: null,
  activeTurns: {},
  __seenTurns: {},

  setConnection: (connection) => set({ connection }),
  setDevice: (device) => set({ device }),
  setUnauthorized: () =>
    set({ unauthorized: true, connection: "offline", device: null }),
  setActiveSession: (sessionId: string | null) =>
    set(() => {
      const unread: Record<string, number> = { ...get().unread };
      if (sessionId) delete unread[sessionId];
      return { activeSessionId: sessionId, unread };
    }),

  applyBootstrap: ({ projects, sessions, bots, teams }) =>
    set({ projects, sessions, bots: bots ?? [], teams: teams ?? [] }),

  applyHistory: (sessionId: string, lines: HistoryLine[]) =>
    set((state: MobileState) => {
      const items: ChatItem[] = [];
      let currentAssistant: ChatItem | null = null;
      for (const line of lines) {
        if (line.kind === "message") {
          if (line.role === "user") {
            currentAssistant = null;
            items.push({
              key: `user-hist-${sessionId}-${line.ts}-${items.length}`,
              kind: "user",
              text: line.text,
              ts: line.ts,
            });
          }
          continue; // assistant/system 的 message 行由 runtime 事件渲染
        }
        const ev = line.event;
        if (ev.type === "message.delta") {
          if (
            currentAssistant &&
            currentAssistant.kind === "assistant" &&
            currentAssistant.turnId === ev.turnId
          ) {
            currentAssistant.text += ev.delta;
          } else {
            currentAssistant = {
              key: `bot-${sessionId}-${ev.turnId}`,
              kind: "assistant",
              turnId: ev.turnId,
              text: ev.delta,
              streaming: false,
              failedMessage: null,
            };
            items.push(currentAssistant);
          }
        } else if (ev.type === "tool.invoked") {
          currentAssistant = null;
          items.push({
            key: `tool-${sessionId}-${ev.stepKey ?? ev.toolName}-${ev.turnId}`,
            kind: "tool",
            turnId: ev.turnId,
            toolName: ev.toolName,
            summary: ev.summary,
            failed: Boolean(ev.failed),
          });
        } else if (ev.type === "approval.required") {
          currentAssistant = null;
          items.push({
            key: `approval-${sessionId}-${ev.approvalId}`,
            kind: "approval",
            approvalId: ev.approvalId,
            turnId: ev.turnId,
            payload: ev.payload,
            status: "pending",
          });
        } else if (ev.type === "approval.resolved") {
          const target: ChatItem | undefined = items.find(
            (it: ChatItem) =>
              it.kind === "approval" && it.approvalId === ev.approvalId,
          );
          if (target && target.kind === "approval") {
            target.status = ev.decision === "deny" ? "denied" : "allowed";
          }
        } else if (ev.type === "turn.failed") {
          if (
            currentAssistant &&
            currentAssistant.kind === "assistant" &&
            currentAssistant.turnId === ev.turnId
          ) {
            currentAssistant.failedMessage = ev.messageZh;
          }
        }
      }
      // 水位只增不减：历史分页（更早的行）不允许让游标回退
      let maxSeen = Number.parseInt(state.sseWatermark[sessionId] ?? "0", 10);
      for (const line of lines) {
        if (line.kind === "runtime") {
          const n = Number.parseInt(line.sseId, 10);
          if (Number.isFinite(n) && n > maxSeen) maxSeen = n;
        }
      }
      // M1 修复：按 key 去重合并而非整体替换 ——
      // 本次历史的行通常是「更早的一页」，插在头部；
      // 已存在的 item（可能已流式渲染更多文本）优先保留；
      // 乐观插入的用户消息若已出现在历史中则去重删除。
      const existing = state.messages[sessionId] ?? [];
      const newKeys = new Set(items.map((it: ChatItem) => it.key));
      const newUserTexts = new Set(
        items.filter((it: ChatItem) => it.kind === "user").map((it) => it.text),
      );
      const kept = existing.filter((it: ChatItem) => {
        if (newKeys.has(it.key)) return false;
        if (it.kind === "user" && newUserTexts.has(it.text)) return false;
        return true;
      });
      return {
        messages: { ...state.messages, [sessionId]: [...items, ...kept] },
        sseWatermark: { ...state.sseWatermark, [sessionId]: String(maxSeen) },
      };
    }),

  applyRuntime: (sessionId: string, sseId: string, event: RuntimeEvent) => {
    const state: MobileState = get();
    // 按 sseId 去重：只处理严格递增的序号
    const last: number = Number.parseInt(state.sseWatermark[sessionId] ?? "0", 10);
    const cur: number = Number.parseInt(sseId, 10);
    if (Number.isFinite(cur) && Number.isFinite(last) && cur <= last) return;

    const items: ChatItem[] = [...(state.messages[sessionId] ?? [])];
    const upsert = (item: ChatItem): void => {
      const idx: number = items.findIndex((it: ChatItem) => it.key === item.key);
      if (idx >= 0) items[idx] = item;
      else items.push(item);
    };

    const activeTurn: string | undefined = state.activeTurns[sessionId];
    const turns: Record<string, string> = { ...state.activeTurns };
    // L3：未读按 turn 维度 —— 每 turn 首条 delta / approval.required 才 +1
    const seenTurns: Record<string, boolean> = { ...state.__seenTurns };
    let unreadDelta = 0;
    const markTurnSeen = (turnId: string): void => {
      const key = `${sessionId}:${turnId}`;
      if (!seenTurns[key]) {
        seenTurns[key] = true;
        unreadDelta += 1;
      }
    };

    switch (event.type) {
      case "turn.started":
        if (event.threadId === sessionId) turns[sessionId] = event.turnId;
        break;
      case "message.delta": {
        const existing: ChatItem | undefined = items.find(
          (it: ChatItem) =>
            it.kind === "assistant" && it.turnId === event.turnId,
        );
        // 该 turn 首次出现可见文本才计一条未读
        if (!existing) markTurnSeen(event.turnId);
        if (existing && existing.kind === "assistant" && existing.streaming) {
          upsert({ ...existing, text: existing.text + event.delta });
        } else {
          upsert({
            key: `bot-${sessionId}-${event.turnId}`,
            kind: "assistant",
            turnId: event.turnId,
            text: event.delta,
            streaming: true,
            failedMessage: null,
          });
        }
        break;
      }
      case "tool.invoked": {
        upsert({
          key: `tool-${sessionId}-${event.stepKey ?? event.toolName}-${event.turnId}`,
          kind: "tool",
          turnId: event.turnId,
          toolName: event.toolName,
          summary: event.summary,
          failed: Boolean(event.failed),
        });
        break;
      }
      case "approval.required": {
        upsert({
          key: `approval-${sessionId}-${event.approvalId}`,
          kind: "approval",
          approvalId: event.approvalId,
          turnId: event.turnId,
          payload: event.payload,
          status: "pending",
        });
        markTurnSeen(`approval-${event.approvalId}`);
        break;
      }
      case "approval.resolved": {
        const target: ChatItem | undefined = items.find(
          (it: ChatItem) =>
            it.kind === "approval" && it.approvalId === event.approvalId,
        );
        if (target && target.kind === "approval") {
          upsert({
            ...target,
            status: event.decision === "deny" ? "denied" : "allowed",
          });
        }
        break;
      }
      case "turn.completed": {
        const streaming: ChatItem | undefined = items.find(
          (it: ChatItem) => it.kind === "assistant" && it.turnId === event.turnId,
        );
        if (streaming && streaming.kind === "assistant") {
          upsert({ ...streaming, streaming: false });
        }
        if (event.turnId === activeTurn) delete turns[sessionId];
        break;
      }
      case "turn.failed": {
        const streaming: ChatItem | undefined = items.find(
          (it: ChatItem) => it.kind === "assistant" && it.turnId === event.turnId,
        );
        if (streaming && streaming.kind === "assistant") {
          upsert({ ...streaming, streaming: false, failedMessage: event.messageZh });
        }
        if (event.turnId === activeTurn) delete turns[sessionId];
        break;
      }
      default:
        break;
    }

    const watermark: Record<string, string> = { ...state.sseWatermark, [sessionId]: sseId };
    const isActive: boolean = state.activeSessionId === sessionId;
    const unread: Record<string, number> = isActive
      ? state.unread
      : unreadDelta > 0
        ? {
            ...state.unread,
            [sessionId]: (state.unread[sessionId] ?? 0) + unreadDelta,
          }
        : state.unread;

    set({
      messages: { ...state.messages, [sessionId]: items },
      sseWatermark: watermark,
      activeTurns: turns,
      unread,
      __seenTurns: seenTurns,
    });
  },

  applyPresence: (deviceId: string, deviceName: string, online: boolean) => {
    const device: DeviceInfo | null = get().device;
    if (device && device.deviceId === deviceId) {
      set({ device: { ...device, deviceName, online } });
    }
  },

  markSent: (sessionId: string, text: string) =>
    set((state: MobileState) => {
      const items = [
        ...(state.messages[sessionId] ?? []),
        {
          key: `user-local-${Date.now()}-${userSeq++}`,
          kind: "user" as const,
          text,
          ts: new Date().toISOString(),
        },
      ];
      return { messages: { ...state.messages, [sessionId]: items } };
    }),

  markBusyTurn: (sessionId: string, turnId: string | null) =>
    set((state: MobileState) => {
      const activeTurns = { ...state.activeTurns };
      if (turnId) activeTurns[sessionId] = turnId;
      else delete activeTurns[sessionId];
      return { activeTurns };
    }),

  resetSessions: () =>
    set({
      projects: [],
      sessions: [],
      messages: {},
      unread: {},
      sseWatermark: {},
      activeTurns: {},
      __seenTurns: {},
    }),
}));

/** 断线重连后用于 events.subscribe 的 since 游标快照。 */
export function currentSinceMap(): Record<string, string> {
  return { ...useMobileStore.getState().sseWatermark };
}
