import { randomUUID } from "node:crypto";
import { STEER_SETTLE_GRACE_MS, STEER_UNSETTLED_ANSWER_MS, type RuntimeEvent } from "@botmaestro/protocol";
import type { TurnContext, EngineDriver } from "@botmaestro/driver-core";
import type { BotMeta } from "@botmaestro/protocol";
import { AppError } from "../http/middleware/error-handler.js";
import type { EventHub } from "../events/event-hub.js";
import type { DriverHost } from "./driver-host.js";
import type { PermissionBroker } from "./permission-broker.js";
import type { PersistedQueuedMessage, QueueStore } from "../persistence/queue-store.js";

interface ActiveTurn {
  turnId: string;
  threadId: string;
  interrupt: () => Promise<void>;
  queuedId?: string;
  cancelled?: boolean;
}

class QueueLaunchCancelled extends Error {}

export type TurnContextInput =
  | TurnContext
  | {
      threadId: string;
      resolve: () => Promise<TurnContext> | TurnContext;
    };

/** 排队等待的回合（M4-1 R7）：受理时暂存上下文或上下文工厂，队首轮次结束后自动启动。 */
interface QueuedTurn {
  queueId: string;
  threadId: string;
  input: TurnContextInput;
  bot: BotMeta;
  onStarted?: (result: { turnId: string; threadId: string; status: "started" }) => void;
  /** 可序列化恢复载荷（用户消息入口携带）；缺失则该条不持久化、重启不可恢复。 */
  persist?: PersistedQueuedMessage;
}

function inputThreadId(input: TurnContextInput): string {
  return input.threadId;
}

function isContextFactory(
  input: TurnContextInput,
): input is Exclude<TurnContextInput, TurnContext> {
  return typeof (input as { resolve?: unknown }).resolve === "function";
}

async function resolveTurnContext(input: TurnContextInput): Promise<TurnContext> {
  return isContextFactory(input) ? input.resolve() : input;
}

export type StartBotTurnResult =
  | { turnId: string; threadId: string; status: "started" }
  | { turnId: string; threadId: string; status: "queued"; queuePosition: number };

export class TurnManager {
  private readonly activeByThread = new Map<string, ActiveTurn>();
  /** L1 steering unsettled 窗口（TECH §7）：turnId → 窗口截止时间。 */
  private readonly steerWindows = new Map<string, number>();
  /** 已排定的延迟释放（去重）。 */
  private readonly pendingReleases = new Set<string>();
  /** per-session 排队队列（M4-1 R7，第一版内存队列，不持久化）。 */
  private readonly queueByThread = new Map<string, QueuedTurn[]>();
  private readonly queueOrder: QueuedTurn[] = [];
  /** 排队出队泵的去重守卫。 */
  private pumping = false;
  private readonly heldThreads = new Set<string>();
  /** reattach（M4-1 R6）注册的 hub 终结事件监听取消函数。 */
  private readonly reattachListeners = new Map<string, () => void>();

  constructor(
    private readonly driverHost: DriverHost,
    private readonly hub: EventHub,
    private readonly broker: PermissionBroker,
    private readonly maxGlobalActiveTurns: number,
    private readonly maxQueuedTurnsPerSession: number = maxGlobalActiveTurns,
    private readonly queueStore?: QueueStore,
  ) {}

  /**
   * 启动 Bot 回合。opts.queue 为真（用户消息入口）时，同会话忙、全局并发满
   * 或已有可启动排队回合都入队受理（turn.queued 事件 + queued 返回值），
   * 槽位释放后按全局顺序出队启动。单会话队列上限与全局并发上限独立；
   * 超限抛 429。
   */
  async startBotTurn(
    input: TurnContextInput,
    bot: BotMeta,
    opts: {
      queue?: boolean;
      onStarted?: (result: { turnId: string; threadId: string; status: "started" }) => void;
      continuation?: boolean;
      /** 重启恢复重排队时复用原 queueId（保持 transcript 中 turn.queued 关联不断）。 */
      queueId?: string;
      /** 用户消息入口的恢复载荷：受理入队即落盘，重启后可重建上下文重排队。 */
      persist?: Omit<PersistedQueuedMessage, "queueId" | "enqueuedAt">;
      /**
       * 重启恢复专用：强制走「入队 → 泵出」路径而非空闲直启。
       * 直启没有 queuedId 关联（turn.started 缺queuedId）且 del 不落盘，
       * 会把恢复消息变成每次重启都复活一次的僵尸。
       */
      forceQueue?: boolean;
    } = {},
  ): Promise<StartBotTurnResult> {
    const threadId = inputThreadId(input);
    if (opts.forceQueue) {
      const result = await this.enqueue(input, bot, opts);
      this.pumpQueues();
      return result;
    }
    const queuedForThread = this.queueByThread.get(threadId)?.length ?? 0;
    if (this.activeByThread.has(threadId)) {
      if (!opts.queue) {
        throw new AppError("THREAD_BUSY", "当前会话正在生成中，请稍后再试", 409);
      }
      return this.enqueue(input, bot, opts);
    }
    if (
      !opts.continuation &&
      (queuedForThread > 0 || this.heldThreads.has(threadId))
    ) {
      if (!opts.queue) {
        throw new AppError("THREAD_BUSY", "当前会话正在生成中，请稍后再试", 409);
      }
      return this.enqueue(input, bot, opts);
    }
    if (this.activeByThread.size >= this.maxGlobalActiveTurns) {
      if (opts.queue) return this.enqueue(input, bot, opts);
      throw new AppError("TOO_MANY_TURNS", "并发生成过多，请稍后再试", 429);
    }
    if (!opts.continuation && this.hasLaunchableQueuedTurn()) {
      if (opts.queue) return this.enqueue(input, bot, opts);
      throw new AppError("TOO_MANY_TURNS", "并发生成过多，请稍后再试", 429);
    }
    return this.launch(input, bot, opts.onStarted);
  }

  private hasLaunchableQueuedTurn(): boolean {
    return this.queueOrder.some(
      (entry) => !this.activeByThread.has(entry.threadId) && !this.heldThreads.has(entry.threadId),
    );
  }

  holdThread(threadId: string): void {
    this.heldThreads.add(threadId);
  }

  releaseThreadHold(threadId: string): void {
    if (!this.heldThreads.delete(threadId)) return;
    this.pumpQueues();
  }

  private async launch(
    input: TurnContextInput,
    bot: BotMeta,
    onStarted?: (result: { turnId: string; threadId: string; status: "started" }) => void,
    queuedId?: string,
  ): Promise<StartBotTurnResult> {
    const threadId = inputThreadId(input);
    const driver = this.driverHost.getDriver(bot.engine);
    if (!driver) {
      throw new AppError(
        "ENGINE_UNAVAILABLE",
        `未检测到 ${bot.engine} Driver`,
        503,
      );
    }

    const slot: ActiveTurn = {
      turnId: "",
      threadId,
      interrupt: async () => {},
      ...(queuedId ? { queuedId } : {}),
    };
    this.activeByThread.set(threadId, slot);

    let ctx: TurnContext;
    try {
      ctx = await resolveTurnContext(input);
      if (ctx.threadId !== threadId) {
        throw new AppError("INTERNAL", "排队上下文 threadId 不一致", 500);
      }
    } catch (err) {
      this.releaseSlot(threadId, slot);
      throw err;
    }

    if (slot.cancelled) {
      throw new QueueLaunchCancelled();
    }

    let boundTurnId = "";

    const releaseIfTerminal = (ev: RuntimeEvent) => {
      if (
        (ev.type === "turn.completed" || ev.type === "turn.failed") &&
        ev.threadId === threadId
      ) {
        // 槽位身份守卫：interrupt 后旧回合的终结事件可能晚于排队出队到达，
        // 只允许当初启动该回合的闭包释放自己的槽位，防止误删新槽位。
        if (this.activeByThread.get(threadId) !== slot) return;
        const tid = ev.turnId;
        // L1 unsettled 窗口（TECH §7）：插话写出后 ≤30s 未答复、或答复回合结束
        // ≤3s 内均视为仍在工作——窗口内的结束事件延迟宽限后才释放会话槽位。
        const windowUntil = this.steerWindows.get(tid);
        if (windowUntil !== undefined && Date.now() < windowUntil) {
          this.scheduleDelayedRelease(threadId, tid, slot);
          return;
        }
        this.steerWindows.delete(tid);
        this.releaseSlot(threadId, slot);
      }
    };

    const sink = (ev: RuntimeEvent) => {
      if (ev.type === "turn.started" && ev.threadId === threadId) {
        boundTurnId = ev.turnId;
        slot.turnId = ev.turnId;
        // R7 持久化关联：出队启动的回合在 turn.started 上携带原 queueId，
        // 客户端与重启恢复据此把「排队占位 → 真实 turnId」对上（transcript 可判重）。
        if (slot.queuedId && !ev.queuedId) {
          ev = { ...ev, queuedId: slot.queuedId };
        }
      }
      void this.hub.publish(threadId, ev).then(() => {
        if (ev.type === "approval.required") {
          this.broker.track(ev, driver);
        }
        releaseIfTerminal(ev);
      }).catch((err) => {
        console.error("事件落盘失败", err);
        releaseIfTerminal(ev);
      });
    };

    try {
      const handle = await driver.startTurn(ctx, sink);
      if (slot.cancelled) {
        await handle.interrupt().catch(() => {});
        throw new QueueLaunchCancelled();
      }
      slot.turnId = handle.turnId;
      slot.interrupt = handle.interrupt;
      if (!boundTurnId) {
        boundTurnId = handle.turnId;
      }
      const result = { turnId: handle.turnId, threadId: ctx.threadId, status: "started" as const };
      try {
        onStarted?.(result);
      } catch (err) {
        console.error("回合启动回调失败", err);
      }
      return result;
    } catch (err) {
      this.releaseSlot(threadId, slot);
      throw err;
    }
  }

  /**
   * 入队受理（M4-1 R7）。单会话队列独立限长，超限抛 429。
   * 携带 persist 载荷的条目受理即落盘（dataDir/queue.jsonl op 日志），
   * harness 重启后由 ChatService.recoverQueuedMessages 重建重排队。
   */
  private async enqueue(
    input: TurnContextInput,
    bot: BotMeta,
    opts: {
      onStarted?: (result: { turnId: string; threadId: string; status: "started" }) => void;
      queueId?: string;
      persist?: Omit<PersistedQueuedMessage, "queueId" | "enqueuedAt">;
    } = {},
  ): Promise<StartBotTurnResult> {
    const threadId = inputThreadId(input);
    const queue = this.queueByThread.get(threadId) ?? [];
    if (queue.length >= this.maxQueuedTurnsPerSession) {
      throw new AppError("TOO_MANY_TURNS", "排队轮次过多，请稍后再试", 429);
    }
    const queueId = opts.queueId ?? `queued-${randomUUID()}`;
    const persist: PersistedQueuedMessage | undefined = opts.persist
      ? { ...opts.persist, queueId, enqueuedAt: new Date().toISOString() }
      : undefined;
    const entry: QueuedTurn = {
      queueId,
      threadId,
      input,
      bot,
      ...(opts.onStarted ? { onStarted: opts.onStarted } : {}),
      ...(persist ? { persist } : {}),
    };
    // 先落盘后受理：崩溃窗口内用户消息不丢。恢复重排（带 queueId 覆写）跳过——
    // 原 add 行仍在日志里，重复写只会与 compact 竞态（见 compactPersistedQueue）
    if (persist && this.queueStore && !opts.queueId) {
      await this.queueStore.add(persist).catch((err) => {
        console.error("排队消息落盘失败（内存队列仍受理，重启不可恢复）", err);
      });
    }
    queue.push(entry);
    this.queueByThread.set(threadId, queue);
    this.queueOrder.push(entry);

    await this.hub
      .publish(threadId, {
        v: 1,
        type: "turn.queued",
        threadId,
        turnId: entry.queueId,
        position: queue.length,
      })
      .catch(() => {});

    return {
      turnId: entry.queueId,
      threadId,
      status: "queued",
      queuePosition: queue.length,
    };
  }

  /**
   * 槽位释放统一出口：清理 reattach 监听、删除活跃槽位、泵出队首。
   * releaseIfTerminal / 延迟宽限 / interruptTurn / 启动失败共用。
   */
  private releaseSlot(threadId: string, expectedSlot?: ActiveTurn): void {
    if (expectedSlot && this.activeByThread.get(threadId) !== expectedSlot) return;
    const unsub = this.reattachListeners.get(threadId);
    if (unsub) {
      unsub();
      this.reattachListeners.delete(threadId);
    }
    this.activeByThread.delete(threadId);
    this.pumpQueues();
  }

  /** 任一槽位释放都可能让全局并发额度空出来：按全局 FIFO 扫描可启动的队首。 */
  private pumpQueues(): void {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.activeByThread.size < this.maxGlobalActiveTurns) {
        const index = this.queueOrder.findIndex(
          (entry) => !this.activeByThread.has(entry.threadId) && !this.heldThreads.has(entry.threadId),
        );
        if (index < 0) break;
        const [next] = this.queueOrder.splice(index, 1);
        this.removeFromThreadQueue(next);
        void this.launch(next.input, next.bot, next.onStarted, next.queueId)
          .catch(async (err) => {
            if (err instanceof QueueLaunchCancelled) return;
            console.error("排队轮次启动失败", err);
            await this.publishQueuedLaunchFailure(next, err);
          })
          .finally(() => {
            // 终态落定（启动成功 / 失败 / 取消）即落 del：op 日志摘除该条，
            // 崩溃发生在落定前则由恢复逻辑凭 transcript 判重，不会重复执行
            void this.queueStore?.remove(next.queueId).catch(() => {});
          });
      }
    } finally {
      this.pumping = false;
    }
  }

  private removeFromThreadQueue(entry: QueuedTurn): void {
    const queue = this.queueByThread.get(entry.threadId);
    if (!queue) return;
    const index = queue.indexOf(entry);
    if (index >= 0) queue.splice(index, 1);
    if (queue.length === 0) this.queueByThread.delete(entry.threadId);
  }

  /** 排队受理后启动失败也要给用户终态反馈，避免消息静默丢失。 */
  private async publishQueuedLaunchFailure(entry: QueuedTurn, err: unknown): Promise<void> {
    const messageZh =
      err instanceof AppError
        ? err.message
        : `排队消息启动失败：${err instanceof Error ? err.message : String(err)}`;
    const code = err instanceof AppError ? err.code : "QUEUE_START_FAILED";
    await this.hub
      .publish(entry.threadId, {
        v: 1,
        type: "turn.failed",
        threadId: entry.threadId,
        turnId: entry.queueId,
        code,
        messageZh,
      })
      .catch((publishErr) => {
        console.error("排队轮次失败事件落盘失败", publishErr);
      });
  }

  /**
   * 恢复结束后的日志压实：以「当前仍在内存队列等待」的条目为准重写。
   * 出队即脱离 queueOrder（in-flight 不含在内）是安全口径：
   * in-flight/已终态条目的 del 无论何时落盘，重放结果都一致——
   * 而「add 被压实重写、del 却被抹掉」的僵尸场景因此不可能出现。
   */
  async compactPersistedQueue(): Promise<void> {
    if (!this.queueStore) return;
    const live = this.queueOrder
      .map((entry) => entry.persist)
      .filter((p): p is PersistedQueuedMessage => p !== undefined);
    await this.queueStore.compact(live).catch((err) => {
      console.error("排队日志压实失败", err);
    });
  }

  async interruptTurn(turnId: string): Promise<{ threadId: string }> {
    for (const rec of this.activeByThread.values()) {
      if (rec.turnId === turnId || rec.queuedId === turnId) {
        rec.cancelled = true;
        const cancellingQueuedLaunch = rec.queuedId === turnId && rec.turnId === "";
        await rec.interrupt();
        // 槽位身份守卫：await interrupt 期间旧回合的终结事件可能已释放槽位并
        // 泵出队首占住同一 threadId，不带身份校验会误删新回合的槽位。
        this.releaseSlot(rec.threadId, rec);
        if (cancellingQueuedLaunch) {
          await this.hub
            .publish(rec.threadId, {
              v: 1,
              type: "turn.failed",
              threadId: rec.threadId,
              turnId,
              code: "CANCELLED",
              messageZh: "排队消息已取消",
            })
            .catch(() => {});
        }
        return { threadId: rec.threadId };
      }
    }
    const queuedIndex = this.queueOrder.findIndex((entry) => entry.queueId === turnId);
    if (queuedIndex >= 0) {
      const [entry] = this.queueOrder.splice(queuedIndex, 1);
      this.removeFromThreadQueue(entry);
      void this.queueStore?.remove(entry.queueId).catch(() => {});
      await this.hub
        .publish(entry.threadId, {
          v: 1,
          type: "turn.failed",
          threadId: entry.threadId,
          turnId: entry.queueId,
          code: "CANCELLED",
          messageZh: "排队消息已取消",
        })
        .catch(() => {});
      return { threadId: entry.threadId };
    }
    throw new AppError("NOT_FOUND", `Turn ${turnId} 不存在或已结束`, 404);
  }

  /**
   * 活跃回合查询（steering L2 前置校验）。
   * 槽位已登记但 driver 尚未回填 turnId 的启动窗口内返回 null——
   * 空 turnId 对 steer / interrupt 等调用方无意义，且会被误当成新回合 id。
   */
  getActive(threadId: string): { turnId: string } | null {
    const rec = this.activeByThread.get(threadId);
    if (!rec || rec.turnId === "") return null;
    return { turnId: rec.turnId };
  }

  /**
   * 重启认领（M4-1 R6）：为 daemon 对账保留的存活进程重建 ActiveTurn 槽位，
   * interrupt 走 driver.interrupt(turnId)；终结事件（turn.completed/failed）
   * 经 hub 监听接续 releaseIfTerminal 路径。已占用槽位返回 false。
   */
  reattach(threadId: string, turnId: string, driver: EngineDriver): boolean {
    if (this.activeByThread.has(threadId)) return false;

    const slot: ActiveTurn = {
      turnId,
      threadId,
      interrupt: () => driver.interrupt(turnId),
    };
    this.activeByThread.set(threadId, slot);

    const unsub = this.hub.tap((ev) => {
      if (ev.threadId !== threadId) return;
      if (
        (ev.type === "turn.completed" || ev.type === "turn.failed") &&
        ev.turnId === turnId
      ) {
        // 与 launch 的 releaseIfTerminal 同一宽限语义（L1 unsettled 窗口）
        const windowUntil = this.steerWindows.get(turnId);
        if (windowUntil !== undefined && Date.now() < windowUntil) {
          unsub();
          this.scheduleDelayedRelease(threadId, turnId, slot);
          return;
        }
        this.steerWindows.delete(turnId);
        unsub();
        this.releaseSlot(threadId, slot);
      }
    });
    this.reattachListeners.set(threadId, unsub);

    void this.hub
      .publish(threadId, {
        v: 1,
        type: "turn.reattached",
        threadId,
        turnId,
      })
      .catch(() => {});

    return true;
  }

  /**
   * L1 插话已写出（TECH §7）：进入 unsettled 窗口（≤30s 未答复视为仍在工作）。
   * 窗口内的回合结束事件延迟宽限后才释放会话槽位。
   */
  markSteered(turnId: string): void {
    this.steerWindows.set(turnId, Date.now() + STEER_UNSETTLED_ANSWER_MS);
  }

  private scheduleDelayedRelease(
    threadId: string,
    turnId: string,
    slot: ActiveTurn,
  ): void {
    if (this.pendingReleases.has(turnId)) return;
    this.pendingReleases.add(turnId);
    const timer = setTimeout(() => {
      this.pendingReleases.delete(turnId);
      this.steerWindows.delete(turnId);
      // 槽位身份守卫：宽限期间若槽位已被替换（interrupt + 出队），不误删新槽位
      if (this.activeByThread.get(threadId) === slot) {
        this.releaseSlot(threadId, slot);
      }
    }, STEER_SETTLE_GRACE_MS);
    timer.unref();
  }

  /**
   * 等待回合结束事件（steering L2：打断后等回合结束再发送，上限 20s）。
   * v0.7 全部引擎 interruptSettle=false，「回合结束」即等价于进程收尾；
   * interruptSettle=true 的引擎需在此扩展等待 ProcHandle 退出（TODO M4）。
   */
  waitTurnEnd(turnId: string, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const unsub = this.hub.tap((ev: RuntimeEvent) => {
        if (
          (ev.type === "turn.completed" || ev.type === "turn.failed") &&
          ev.turnId === turnId
        ) {
          cleanup(true);
        }
      });
      const timer = setTimeout(() => cleanup(false), timeoutMs);
      timer.unref();
      function cleanup(result: boolean): void {
        clearTimeout(timer);
        unsub();
        resolve(result);
      }
    });
  }

  get activeCount(): number {
    return this.activeByThread.size;
  }

  async cancelAll(): Promise<void> {
    const jobs = [...this.activeByThread.values()].map(async (rec) => {
      try {
        await rec.interrupt();
      } catch {
        /* 进程退出中 */
      }
      // 优雅关闭：仅清理槽位与监听，不出队启动排队轮次
      const unsub = this.reattachListeners.get(rec.threadId);
      if (unsub) {
        unsub();
        this.reattachListeners.delete(rec.threadId);
      }
      this.activeByThread.delete(rec.threadId);
    });
    await Promise.all(jobs);
  }

  /**
   * daemon 保活退出：只解开 harness 侧登记，不 interrupt 引擎进程；
   * 下次启动经 daemon list/replay 对账回挂。
   */
  abandonAll(): void {
    for (const unsub of this.reattachListeners.values()) unsub();
    this.reattachListeners.clear();
    this.activeByThread.clear();
    this.queueByThread.clear();
    this.queueOrder.length = 0;
    this.heldThreads.clear();
    this.steerWindows.clear();
    this.pendingReleases.clear();
  }
}
