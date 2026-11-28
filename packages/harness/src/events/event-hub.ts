import type { RuntimeEvent } from "@botmaestro/protocol";
import type { TranscriptStore } from "../persistence/transcript-store.js";

export type RuntimeOutbound = RuntimeEvent & { sseId: string };

type Subscriber = (ev: RuntimeOutbound) => void;

export class EventHub {
  private readonly subs = new Map<string, Set<Subscriber>>();
  private readonly seq = new Map<string, number>();
  /** 全局 tap：不区分 thread，发布时全部回调（Relay 事件转发用）。 */
  private readonly taps = new Set<Subscriber>();

  constructor(private readonly transcripts: TranscriptStore) {}

  nextSseId(threadId: string): string {
    const n = (this.seq.get(threadId) ?? 0) + 1;
    this.seq.set(threadId, n);
    return String(n);
  }

  hydrateSeqFromStore(threadId: string, lines: { sseId: string }[]): void {
    let max = this.seq.get(threadId) ?? 0;
    for (const line of lines) {
      const n = Number.parseInt(line.sseId, 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
    this.seq.set(threadId, max);
  }

  subscribe(threadId: string, fn: Subscriber): () => void {
    let set = this.subs.get(threadId);
    if (!set) {
      set = new Set();
      this.subs.set(threadId, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  }

  /** 全局订阅所有 thread 的发布事件（含 sseId）；返回取消函数。 */
  tap(fn: Subscriber): () => void {
    this.taps.add(fn);
    return () => this.taps.delete(fn);
  }

  closeAll(): void {
    this.subs.clear();
    this.taps.clear();
  }

  async publish(threadId: string, event: RuntimeEvent): Promise<RuntimeOutbound> {
    const sseId = this.nextSseId(threadId);
    const outbound: RuntimeOutbound = { ...event, sseId };
    await this.transcripts.append(threadId, {
      kind: "runtime",
      sseId,
      event,
    });
    const set = this.subs.get(threadId);
    if (set) {
      for (const fn of set) fn(outbound);
    }
    for (const fn of this.taps) fn(outbound);
    return outbound;
  }
}