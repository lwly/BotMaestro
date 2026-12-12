import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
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

  /**
   * sseId 高位水位持久化（dataDir/sse-seq.json）：
   * transcript 被清空后内存序号仍在，但进程重启会归零——客户端拿着清空前的
   * Last-Event-ID 重连会静默漏掉重新计数的事件。水位只增不减，
   * 恢复时取「transcript 扫描」与「持久化水位」的较大者。
   */
  private highwaters: Map<string, number> | null = null;
  private highwaterDirty = false;
  private highwaterTimer: NodeJS.Timeout | null = null;

  private highwaterPath(): string {
    return join(this.transcripts.dataDir, "sse-seq.json");
  }

  private async loadHighwaters(): Promise<Map<string, number>> {
    if (this.highwaters) return this.highwaters;
    const map = new Map<string, number>();
    try {
      const raw = await readFile(this.highwaterPath(), "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0) {
          map.set(key, Math.floor(value));
        }
      }
    } catch {
      /* 文件不存在或损坏：从空水位开始，transcript 扫描仍兜底 */
    }
    this.highwaters = map;
    return map;
  }

  private markHighwater(threadId: string, n: number): void {
    if (!this.highwaters) return;
    const cur = this.highwaters.get(threadId) ?? 0;
    if (n <= cur) return;
    this.highwaters.set(threadId, n);
    this.highwaterDirty = true;
    if (!this.highwaterTimer) {
      this.highwaterTimer = setTimeout(() => {
        this.highwaterTimer = null;
        void this.flushHighwaters().catch(() => {});
      }, 2000);
      this.highwaterTimer.unref();
    }
  }

  /** 把脏水位落盘（tmp+rename 原子）；优雅关闭时由 AppContext 调用。 */
  async flushHighwaters(): Promise<void> {
    if (!this.highwaters || !this.highwaterDirty) return;
    this.highwaterDirty = false;
    const body = `${JSON.stringify(Object.fromEntries(this.highwaters))}\n`;
    await mkdir(this.transcripts.dataDir, { recursive: true });
    const fp = this.highwaterPath();
    const tmp = `${fp}.${process.pid}.tmp`;
    await writeFile(tmp, body, "utf8");
    await rename(tmp, fp);
  }

  nextSseId(threadId: string): string {
    const n = (this.seq.get(threadId) ?? 0) + 1;
    this.seq.set(threadId, n);
    this.markHighwater(threadId, n);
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
      pending = this.loadHighwaters()
        .then(() => this.transcripts.readRuntimeSince(threadId, undefined))
        .then((rows) => {
          this.hydrateSeqFromStore(threadId, rows);
          // 持久化水位兜底：transcript 清空/压缩后扫描结果可能归零，
          // 序号只增不减，避免重连客户端持旧 Last-Event-ID 漏事件。
          const high = this.highwaters?.get(threadId) ?? 0;
          const cur = this.seq.get(threadId) ?? 0;
          this.seq.set(threadId, Math.max(cur, high));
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
    const emit = (): void => {
      const set = this.subs.get(threadId);
      if (set) {
        for (const fn of set) fn(outbound);
      }
      for (const fn of this.taps) fn(outbound);
    };
    // message.delta 先推送后落盘：delta 行最多缓冲 100ms 才 flush，
    // 等落盘再推会让 SSE/relay 的打字输出成批卡顿；delta 不是恢复关键数据
    // （重放以 message.completed 等骨架事件为准），崩溃丢尾段可接受。
    // 其余事件保持先落盘后推送的口径不变。
    if (event.type === "message.delta") {
      emit();
      await this.transcripts.append(threadId, {
        kind: "runtime",
        sseId,
        event: enriched,
      });
    } else {
      await this.transcripts.append(threadId, {
        kind: "runtime",
        sseId,
        event: enriched,
      });
      emit();
    }
    return outbound;
  }
}