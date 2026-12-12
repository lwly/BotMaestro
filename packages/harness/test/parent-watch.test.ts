import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PARENT_GONE_LOG,
  PARENT_WATCH_INTERVAL_MS,
  startParentWatch,
  type ParentWatchOptions,
} from "../src/runtime/parent-watch.js";

/** 可控假定时器：记录 unref 调用，支持手动触发与清理。 */
interface FakeTimer {
  cb: () => void;
  unrefCalls: number;
  cleared: boolean;
}

function createFakeTimerEnv() {
  const timers: FakeTimer[] = [];
  const setIntervalImpl = ((cb: () => void) => {
    const timer: FakeTimer = {
      cb,
      unrefCalls: 0,
      cleared: false,
      // 模拟 NodeJS.Timeout.unref：记录调用次数（验证不阻塞正常退出）
      unref() {
        this.unrefCalls += 1;
      },
    };
    timers.push(timer);
    return timer as unknown as ReturnType<typeof setInterval>;
  }) as unknown as typeof setInterval;
  const clearIntervalImpl = ((timer: unknown) => {
    (timer as FakeTimer).cleared = true;
  }) as unknown as typeof clearInterval;
  return { timers, setIntervalImpl, clearIntervalImpl };
}

function makeOptions(
  overrides: Partial<ParentWatchOptions> = {},
): ParentWatchOptions & { fake: ReturnType<typeof createFakeTimerEnv> } {
  const fake = createFakeTimerEnv();
  return {
    fake,
    enabled: true,
    intervalMs: PARENT_WATCH_INTERVAL_MS,
    onParentGone: () => {},
    setIntervalImpl: fake.setIntervalImpl,
    clearIntervalImpl: fake.clearIntervalImpl,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("startParentWatch", () => {
  it("默认启用：创建周期定时器并 unref（不阻塞正常退出）", () => {
    const opts = makeOptions();
    const handle = startParentWatch(opts);
    expect(opts.fake.timers).toHaveLength(1);
    expect(opts.fake.timers[0]!.unrefCalls).toBe(1);
    expect(handle.isRunning()).toBe(true);
  });

  it("显式关闭（enabled=false）：不创建任何定时器", () => {
    const opts = makeOptions({ enabled: false });
    const handle = startParentWatch(opts);
    expect(opts.fake.timers).toHaveLength(0);
    expect(handle.isRunning()).toBe(false);
    handle.stop();
  });

  it("ppid 不变：不触发退出回调", () => {
    const ppid = 100;
    const onParentGone = vi.fn();
    const opts = makeOptions({ getInitialPpid: () => 100, getPpid: () => ppid, onParentGone });
    const handle = startParentWatch(opts);
    // 模拟多次探测，ppid 始终未变
    for (let i = 0; i < 5; i++) {
      opts.fake.timers[0]!.cb();
    }
    expect(onParentGone).not.toHaveBeenCalled();
    expect(handle.isRunning()).toBe(true);
  });

  it("ppid 变化：触发 onParentGone 并停止探测（防重入）", async () => {
    let ppid = 100;
    const onParentGone = vi.fn();
    const opts = makeOptions({ getInitialPpid: () => 100, getPpid: () => ppid, onParentGone });
    const handle = startParentWatch(opts);
    ppid = 1; // 被 reparent 到 launchd
    opts.fake.timers[0]!.cb();
    // 等待异步回调排空
    await Promise.resolve();
    expect(onParentGone).toHaveBeenCalledTimes(1);
    expect(opts.fake.timers[0]!.cleared).toBe(true);
    expect(handle.isRunning()).toBe(false);
    // 再次触发（残余tick）不会重复回调
    opts.fake.timers[0]!.cb();
    await Promise.resolve();
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("onParentGone 抛错时以非 0 码强制退出（不留僵尸）", async () => {
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const opts = makeOptions({
      getInitialPpid: () => 100,
      getPpid: () => 1,
      onParentGone: () => {
        throw new Error("boom");
      },
    });
    startParentWatch(opts);
    opts.fake.timers[0]!.cb();
    // 回调经 Promise 链异步承接，等宏任务排空后再断言
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("stop() 显式停止：清理定时器且不再触发回调", () => {
    let ppid = 100;
    const onParentGone = vi.fn();
    const opts = makeOptions({ getInitialPpid: () => 100, getPpid: () => ppid, onParentGone });
    const handle = startParentWatch(opts);
    handle.stop();
    expect(opts.fake.timers[0]!.cleared).toBe(true);
    expect(handle.isRunning()).toBe(false);
    ppid = 1;
    opts.fake.timers[0]!.cb();
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("导出常量符合设计：3s 周期与防孤儿日志文案", () => {
    expect(PARENT_WATCH_INTERVAL_MS).toBe(3_000);
    expect(PARENT_GONE_LOG).toContain("父进程已退出");
    expect(PARENT_GONE_LOG).toContain("防孤儿占端口");
  });
});
