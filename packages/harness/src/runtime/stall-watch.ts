import { STALL_IDLE_MS, type RuntimeEvent } from "@botmaestro/protocol";
import type { EventHub } from "../events/event-hub.js";

interface StallTrack {
  threadId: string;
  turnId: string;
  lastProgressAt: number;
  /** 已发过 stalled；有新进展后重置 */
  notified: boolean;
}

/**
 * turn.stalled 软提示（TECH §6.1）：回合连续 STALL_IDLE_MS（5 分钟）无可见进展
 * （助手输出/工具/审批重置计时）发一次通知，不自动停止；有新进展后重新计时。
 */
export class StallWatch {
  private readonly tracks = new Map<string, StallTrack>();
  private timer: NodeJS.Timeout | null = null;
  private unsub: (() => void) | null = null;

  constructor(
    private readonly hub: EventHub,
    private readonly now: () => number = Date.now,
    private readonly idleMs: number = STALL_IDLE_MS,
    private readonly checkIntervalMs: number = 30_000,
  ) {}

  start(): void {
    if (this.timer) return;
    this.unsub = this.hub.tap((event) => this.onEvent(event));
    this.timer = setInterval(() => this.check(), this.checkIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsub?.();
    this.unsub = null;
    this.tracks.clear();
  }

  /** 供测试直接推进时钟的检查入口。 */
  check(): void {
    const now = this.now();
    for (const track of this.tracks.values()) {
      const idle = now - track.lastProgressAt;
      if (idle >= this.idleMs && !track.notified) {
        track.notified = true;
        void this.hub
          .publish(track.threadId, {
            v: 1,
            type: "turn.stalled",
            threadId: track.threadId,
            turnId: track.turnId,
            idleMs: idle,
          })
          .catch(() => {});
      }
    }
  }

  private onEvent(event: RuntimeEvent): void {
    const now = this.now();
    if (event.type === "turn.started") {
      this.tracks.set(event.turnId, {
        threadId: event.threadId,
        turnId: event.turnId,
        lastProgressAt: now,
        notified: false,
      });
      return;
    }
    if (event.type === "turn.completed" || event.type === "turn.failed") {
      this.tracks.delete(event.turnId);
      return;
    }
    // 可见进展：助手输出 / 工具 / 审批（按 turnId 归属；无 turnId 的全局事件忽略）
    const turnId =
      "turnId" in event && typeof event.turnId === "string" ? event.turnId : null;
    if (!turnId) return;
    const track = this.tracks.get(turnId);
    if (track) {
      track.lastProgressAt = now;
      track.notified = false;
    }
  }
}
