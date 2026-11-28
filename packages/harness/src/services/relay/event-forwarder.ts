import type { EventHub, RuntimeOutbound } from "../../events/event-hub.js";

/**
 * Relay 事件转发器：挂在 EventHub 的全局 tap 上，
 * 把带 sseId 的 RuntimeEvent 打包成 runtime 信封帧推给云端（纯透传，不改写）。
 */
export class EventForwarder {
  private unsub: (() => void) | null = null;

  constructor(
    private readonly hub: EventHub,
    private readonly send: (outbound: RuntimeOutbound) => void,
  ) {}

  start(): void {
    if (this.unsub) return;
    this.unsub = this.hub.tap((outbound) => {
      try {
        this.send(outbound);
      } catch (err) {
        console.error("relay 事件转发失败", err);
      }
    });
  }

  stop(): void {
    this.unsub?.();
    this.unsub = null;
  }
}
