import { describe, expect, it, vi } from "vitest";
import { StallWatch } from "../src/runtime/stall-watch.js";

function fakeHub() {
  const published: Array<{ threadId: string; event: unknown }> = [];
  const taps = new Set<(e: unknown) => void>();
  return {
    published,
    tap(fn: (e: unknown) => void) {
      taps.add(fn);
      return () => taps.delete(fn);
    },
    async publish(threadId: string, event: unknown) {
      published.push({ threadId, event });
    },
    emit(e: unknown) {
      for (const fn of taps) fn(e);
    },
  };
}

describe("StallWatch turn.stalled 软提示（TECH §6.1）", () => {
  const T0 = 1_000_000;

  function makeHub() {
    const hub = fakeHub();
    return hub as unknown as import("../src/events/event-hub.js").EventHub & ReturnType<typeof fakeHub>;
  }

  it("5 分钟无进展发一次 stalled；不重复；进展后重置", () => {
    let now = T0;
    const hub = makeHub();
    const watch = new StallWatch(hub, () => now, 300_000, 60_000);
    watch.start();

    hub.emit({ v: 1, type: "turn.started", threadId: "s1", turnId: "t1" });
    now += 301_000;
    watch.check();
    expect(hub.published).toHaveLength(1);
    expect(hub.published[0]?.event).toMatchObject({ type: "turn.stalled", turnId: "t1", idleMs: 301000 });

    // 已通知不重复发
    now += 60_000;
    watch.check();
    expect(hub.published).toHaveLength(1);

    // 可见进展（message.delta）重置计时
    hub.emit({ v: 1, type: "message.delta", threadId: "s1", turnId: "t1", delta: "x" });
    now += 100_000;
    watch.check();
    expect(hub.published).toHaveLength(1);

    // 再次超时又发
    now += 301_000;
    watch.check();
    expect(hub.published).toHaveLength(2);

    // 完成后清除
    hub.emit({ v: 1, type: "turn.completed", threadId: "s1", turnId: "t1" });
    now += 400_000;
    watch.check();
    expect(hub.published).toHaveLength(2);
    watch.stop();
  });

  it("审批与工具事件同样算进展", () => {
    let now = T0;
    const hub = makeHub();
    const watch = new StallWatch(hub, () => now, 300_000, 60_000);
    watch.start();
    hub.emit({ v: 1, type: "turn.started", threadId: "s1", turnId: "t2" });
    now += 299_000;
    watch.check();
    expect(hub.published).toHaveLength(0);
    hub.emit({ v: 1, type: "approval.required", threadId: "s1", turnId: "t2", approvalId: "a", kind: "command", payload: { cmd: "ls" } });
    now += 299_000;
    watch.check();
    expect(hub.published).toHaveLength(0);
    now += 2_000;
    watch.check();
    expect(hub.published).toHaveLength(1);
    watch.stop();
  });
});
