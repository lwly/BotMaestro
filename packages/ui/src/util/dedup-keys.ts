/**
 * SSE 重连去重工具（M4-2）。
 *
 * 客户端断连期间，Harness 侧 `?since=` 重放与实时推送会重叠，
 * 同一事件可能被投递多次。事件携带服务端生成的幂等键 dedupKey
 * （格式 `threadId:turnId:type:seq`，见 @botmaestro/protocol 的
 * dedupKeyOf）；订阅侧用 SeenKeys 判重，只处理首次到达的事件。
 */

/** 已见 dedupKey 集合：有限容量、LRU 淘汰语义。 */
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

/** 带 dedupKey 的事件最小形状（RuntimeEvent 的子集，便于纯函数单测）。 */
export interface DedupableEvent {
  dedupKey?: string;
}

/**
 * 判定事件是否应被处理：无 dedupKey 的事件不强造键、始终放行；
 * 有键的事件经 SeenKeys 判重，只接受首次。
 */
export function acceptEventOnce<T extends DedupableEvent>(
  seen: SeenKeys,
  ev: T,
): boolean {
  if (ev.dedupKey === undefined) return true;
  return seen.see(ev.dedupKey);
}
