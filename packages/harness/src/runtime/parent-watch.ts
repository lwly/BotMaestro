/**
 * 父进程死亡自动退出（防孤儿占端口）。
 *
 * 背景：桌面端 App 更新时旧实例被拖进废纸篓，其 harness 子进程被
 * reparent 到 launchd（ppid 变为 1）后残留，长期占用 8799 端口，
 * 新实例启动即报「端口被占用」。这里以 process.ppid 探测兜底：
 * server 启动成功后每 3s 比对 ppid，一旦变化说明父进程已死，
 * 触发优雅退出（复用 main 的 shutdown 路径），从源头杜绝僵尸。
 *
 * 可注入性：ppid getter 与定时器均可注入，供单测在不真正杀进程的
 * 前提下模拟「父进程死亡」与验证 unref 不阻塞正常退出。
 */

/** 默认探测周期（毫秒）。 */
export const PARENT_WATCH_INTERVAL_MS = 3_000;

/** 父进程死亡时的日志文案（与 E2E 断言共用）。 */
export const PARENT_GONE_LOG =
  "父进程已退出，Harness 自动退出（防孤儿占端口）";

export interface ParentWatchOptions {
  /** 开关（来自 config.parentWatchEnabled）；false 时不启动任何定时器。 */
  enabled: boolean;
  /** 启动时取初始 ppid；默认 () => process.ppid。 */
  getInitialPpid?: () => number;
  /** 周期探测取当前 ppid；默认 () => process.ppid。 */
  getPpid?: () => number;
  /** 探测周期；默认 3000ms。 */
  intervalMs?: number;
  /** 父进程死亡回调：main 传优雅退出路径（shutdown），测试传 spy。 */
  onParentGone: () => void | Promise<void>;
  /** 注入定时器工厂（默认全局 setInterval），便于测试。 */
  setIntervalImpl?: typeof setInterval;
  /** 注入定时器清理（默认全局 clearInterval），便于测试。 */
  clearIntervalImpl?: typeof clearInterval;
}

export interface ParentWatchHandle {
  /** 显式停止探测（正常退出路径无需调用：定时器 unref 不阻塞退出）。 */
  stop(): void;
  /** 探测是否仍在运行。 */
  isRunning(): boolean;
}

/**
 * 启动 ppid 探测。仅在 `enabled` 时创建周期定时器；定时器 unref()，
 * 不阻止进程在其他退出路径（SIGTERM/SIGINT、desktop before-quit）下正常退出。
 * ppid 变化（被 reparent 到 launchd/pid 1）即视为父进程已死：
 * 先停表防重入，再调用 onParentGone（由调用方负责最终 process.exit）。
 */
export function startParentWatch(options: ParentWatchOptions): ParentWatchHandle {
  const getInitialPpid = options.getInitialPpid ?? (() => process.ppid);
  const getPpid = options.getPpid ?? getInitialPpid;
  const intervalMs = options.intervalMs ?? PARENT_WATCH_INTERVAL_MS;
  const setIntervalFn = options.setIntervalImpl ?? setInterval;
  const clearIntervalFn = options.clearIntervalImpl ?? clearInterval;

  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;

  if (options.enabled) {
    const initialPpid = getInitialPpid();
    running = true;
    timer = setIntervalFn(() => {
      // 守卫：定时器已被清理（stop 或本次回调内先停表）则不再探测，防重入
      if (timer === undefined) return;
      if (getPpid() !== initialPpid) {
        // 先停表防重入，再走退出回调；回调异常也不能让进程变成无人监管的僵尸
        stop();
        console.error(PARENT_GONE_LOG);
        // 用微任务承接回调（含同步 throw），异常时强制退出而非崩溃悬挂
        void Promise.resolve()
          .then(() => options.onParentGone())
          .catch((err) => {
            console.error("父进程死亡自动退出失败，强制退出", err);
            process.exit(1);
          });
      }
    }, intervalMs);
    // unref：探测定时器不阻止事件循环清空后的正常退出
    timer.unref?.();
  }

  function stop(): void {
    if (timer !== undefined) {
      clearIntervalFn(timer);
      timer = undefined;
    }
    running = false;
  }

  return {
    stop,
    isRunning: () => running && timer !== undefined,
  };
}
