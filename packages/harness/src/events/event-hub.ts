import { dedupKeyOf, type RuntimeEvent } from "@botmaestro/protocol";
import type { TranscriptStore } from "../persistence/transcript-store.js";

export type RuntimeOutbound = RuntimeEvent & { sseId: string };

type Subscriber = (ev: RuntimeOutbound) => void;

/**
 * 订阅侧去重辅助（M4-2）：有限容量的已见 dedupKey 集合（LRU 语义）。
 *
 * SSE 重连重放与实时推送重叠、断连期间补发等场景下，同一事件可能
 * 经多条通道重复到达；订阅方先 `see(dedupKey)` 判重，只处理首次。
 * 容量有限（默认 1024），超出后淘汰最久未命中的键。
 */
export class SeenKeys {
  private readonly keys = new Map<string, true>();

  constructor(private readonly capacity = 1024) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new Error(`SeenKeys capacity 必须为正整数，收到 ${capacity}`);
    }
  }

  /** 首次出现返回 true（应处理）；重复出现返回 false（应忽略）。 */
  see(key: string): boolean {
    if (this.keys.has(key)) {
      // LRU 刷新：删后重插，命中键移到最新端
      this.keys.delete(key);
      this.keys.set(key, true);
      return false;
    }
    this.keys.set(key, true);
    if (this.keys.size > this.capacity) {
      const oldest = this.keys.keys().next().value;
      if (oldest !== undefined) this.keys.delete(oldest);
    }
    return true;
  }

  has(key: string): boolean {
    return this.keys.has(key);
  }

  get size(): number {
    return this.keys.size;
  }

  clear(): void {
    this.keys.clear();
  }
}

/**
 * 把订阅回调包上 dedupKey 判重：重复键的事件被吞掉，
 * 无 dedupKey 的事件（不强造）直接放行保持原有行为。
 */
export function dedupeBySeenKeys(
  seen: SeenKeys,
  fn: Subscriber,
): Subscriber {
  return (ev) => {
    if (ev.dedupKey !== undefined && !seen.see(ev.dedupKey)) return;
    fn(ev);
  };
}

export class EventHub {
  private readonly subs = new Map<string, Set<Subscriber>>();
  private readonly seq = new Map<string, number>();
  /** 同一 thread 只从 transcript 恢复一次序号，并发 publish 共用这一次。 */
  private readonly seqLoading = new Map<string, Promise<void>>();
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

  private ensureSeq(threadId: string): Promise<void> {
    if (this.seq.has(threadId)) return Promise.resolve();
    let pending = this.seqLoading.get(threadId);
    if (!pending) {
      pending = this.transcripts
        .readRuntimeSince(threadId, undefined)
        .then((rows) => {
          this.hydrateSeqFromStore(threadId, rows);
          if (!this.seq.has(threadId)) this.seq.set(threadId, 0);
        })
        .finally(() => {
          this.seqLoading.delete(threadId);
        });
      this.seqLoading.set(threadId, pending);
    }
    return pending;
  }

  async publish(threadId: string, event: RuntimeEvent): Promise<RuntimeOutbound> {
    await this.ensureSeq(threadId);
    const sseId = this.nextSseId(threadId);
    // M4-2：按 threadId:turnId:type:seq 生成幂等键；缺 turnId 等骨架字段的事件
    // 不强造（dedupKey undefined），客户端对无键事件保持原有行为。
    const dedupKey = dedupKeyOf(
      event.threadId ?? threadId,
      event.turnId ?? "",
      event.type,
      sseId,
    );
    const enriched: RuntimeEvent =
      dedupKey !== undefined ? { ...event, dedupKey } : event;
    const outbound: RuntimeOutbound = { ...enriched, sseId };
    await this.transcripts.append(threadId, {
      kind: "runtime",
      sseId,
      event: enriched,
    });
    const set = this.subs.get(threadId);
    if (set) {
      for (const fn of set) fn(outbound);
    }
    for (const fn of this.taps) fn(outbound);
    return outbound;
  }
}