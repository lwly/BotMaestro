import { randomUUID } from "node:crypto";
import { STEER_SETTLE_GRACE_MS, STEER_UNSETTLED_ANSWER_MS, type RuntimeEvent } from "@botmaestro/protocol";
import type { TurnContext, EngineDriver } from "@botmaestro/driver-core";
import type { BotMeta } from "@botmaestro/protocol";
import { AppError } from "../http/middleware/error-handler.js";
import type { EventHub } from "../events/event-hub.js";
import type { DriverHost } from "./driver-host.js";
import type { PermissionBroker } from "./permission-broker.js";

interface ActiveTurn {
  turnId: string;
  threadId: string;
  interrupt: () => Promise<void>;
}

/** 排队等待的回合（M4-1 R7）：受理时暂存上下文，队首轮次结束后自动启动。 */
interface QueuedTurn {
  ctx: TurnContext;
  bot: BotMeta;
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
  /** 排队出队泵的去重守卫。 */
  private readonly pumpingThreads = new Set<string>();
  /** reattach（M4-1 R6）注册的 hub 终结事件监听取消函数。 */
  private readonly reattachListeners = new Map<string, () => void>();

  constructor(
    private readonly driverHost: DriverHost,
    private readonly hub: EventHub,
    private readonly broker: PermissionBroker,
    private readonly maxGlobalActiveTurns: number,
    private readonly maxQueuedTurnsPerSession: number = maxGlobalActiveTurns,
  ) {}

  /**
   * 启动 Bot 回合。opts.queue 为真（用户消息入口）时，同会话上一轮次仍在
   * 生成不再抛 THREAD_BUSY，而是入队受理（turn.queued 事件 + queued 返回值），
   * 当前轮次结束后自动出队启动队首。单会话队列上限与全局并发上限独立；
   * 超限抛 429。
   */
  async startBotTurn(
    ctx: TurnContext,
    bot: BotMeta,
    opts: { queue?: boolean } = {},
  ): Promise<StartBotTurnResult> {
    if (this.activeByThread.has(ctx.threadId)) {
      if (!opts.queue) {
        throw new AppError("THREAD_BUSY", "当前会话正在生成中，请稍后再试", 409);
      }
      return this.enqueue(ctx, bot);
    }
    if (this.activeByThread.size >= this.maxGlobalActiveTurns) {
      throw new AppError("TOO_MANY_TURNS", "并发生成过多，请稍后再试", 429);
    }
    return this.launch(ctx, bot);
  }

  private async launch(ctx: TurnContext, bot: BotMeta): Promise<StartBotTurnResult> {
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
      threadId: ctx.threadId,
      interrupt: async () => {},
    };
    this.activeByThread.set(ctx.threadId, slot);

    let boundTurnId = "";

    const releaseIfTerminal = (ev: RuntimeEvent) => {
      const tid = boundTurnId || slot.turnId;
      if (
        (ev.type === "turn.completed" || ev.type === "turn.failed") &&
        ev.turnId === tid
      ) {
        // 槽位身份守卫：interrupt 后旧回合的终结事件可能晚于排队出队到达，
        // 只允许当初启动该回合的闭包释放自己的槽位，防止误删新槽位。
        if (this.activeByThread.get(ctx.threadId) !== slot) return;
        // L1 unsettled 窗口（TECH §7）：插话写出后 ≤30s 未答复、或答复回合结束
        // ≤3s 内均视为仍在工作——窗口内的结束事件延迟宽限后才释放会话槽位。
        const windowUntil = this.steerWindows.get(tid);
        if (windowUntil !== undefined && Date.now() < windowUntil) {
          this.scheduleDelayedRelease(ctx.threadId, tid, slot);
          return;
        }
        this.steerWindows.delete(tid);
        this.releaseSlot(ctx.threadId);
      }
    };

    const sink = (ev: RuntimeEvent) => {
      if (ev.type === "turn.started" && ev.threadId === ctx.threadId) {
        boundTurnId = ev.turnId;
        slot.turnId = ev.turnId;
      }
      void this.hub.publish(ctx.threadId, ev).then(() => {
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
      slot.turnId = handle.turnId;
      slot.interrupt = handle.interrupt;
      if (!boundTurnId) {
        boundTurnId = handle.turnId;
      }
      return { turnId: handle.turnId, threadId: ctx.threadId, status: "started" };
    } catch (err) {
      this.releaseSlot(ctx.threadId);
      throw err;
    }
  }

  /**
   * 入队受理（M4-1 R7）。单会话队列独立限长，超限抛 429。
   * 第一版为内存队列（GAP §4-5 既定口径），harness 崩溃丢队列不自动重发。
   */
  private async enqueue(
    ctx: TurnContext,
    bot: BotMeta,
  ): Promise<StartBotTurnResult> {
    const queue = this.queueByThread.get(ctx.threadId) ?? [];
    if (queue.length >= this.maxQueuedTurnsPerSession) {
      throw new AppError("TOO_MANY_TURNS", "排队轮次过多，请稍后再试", 429);
    }
    queue.push({ ctx, bot });
    this.queueByThread.set(ctx.threadId, queue);

    await this.hub
      .publish(ctx.threadId, {
        v: 1,
        type: "turn.queued",
        threadId: ctx.threadId,
        position: queue.length,
      })
      .catch(() => {});

    return {
      turnId: "",
      threadId: ctx.threadId,
      status: "queued",
      queuePosition: queue.length,
    };
  }

  /**
   * 槽位释放统一出口：清理 reattach 监听、删除活跃槽位、泵出队首。
   * releaseIfTerminal / 延迟宽限 / interruptTurn / 启动失败共用。
   */
  private releaseSlot(threadId: string): void {
    const unsub = this.reattachListeners.get(threadId);
    if (unsub) {
      unsub();
      this.reattachListeners.delete(threadId);
    }
    this.activeByThread.delete(threadId);
    this.pumpQueues();
  }

  /** 任一槽位释放都可能让全局并发额度空出来：扫描所有排队会话。 */
  private pumpQueues(): void {
    for (const threadId of this.queueByThread.keys()) {
      this.pumpQueue(threadId);
    }
  }

  /** 队首自动出队（M4-1 R7）：逐条尝试启动，单条启动失败跳过继续。 */
  private pumpQueue(threadId: string): void {
    void this.pumpQueueInner(threadId);
  }

  private async pumpQueueInner(threadId: string): Promise<void> {
    if (this.pumpingThreads.has(threadId)) return;
    this.pumpingThreads.add(threadId);
    try {
      const queue = this.queueByThread.get(threadId);
      if (!queue || queue.length === 0) return;
      while (queue.length > 0 && !this.activeByThread.has(threadId)) {
        if (this.activeByThread.size >= this.maxGlobalActiveTurns) return;
        const next = queue.shift()!;
        try {
          await this.launch(next.ctx, next.bot);
          return;
        } catch (err) {
          console.error("排队轮次启动失败", err);
          await this.publishQueuedLaunchFailure(threadId, err);
          // 单条启动失败（引擎不可用等）：跳过，继续尝试下一条
        }
      }
      if (queue.length === 0) {
        this.queueByThread.delete(threadId);
      }
    } finally {
      this.pumpingThreads.delete(threadId);
    }
  }

  /** 排队受理后启动失败也要给用户终态反馈，避免消息静默丢失。 */
  private async publishQueuedLaunchFailure(threadId: string, err: unknown): Promise<void> {
    const messageZh =
      err instanceof AppError
        ? err.message
        : `排队消息启动失败：${err instanceof Error ? err.message : String(err)}`;
    const code = err instanceof AppError ? err.code : "QUEUE_START_FAILED";
    await this.hub
      .publish(threadId, {
        v: 1,
        type: "turn.failed",
        threadId,
        turnId: `queued-${randomUUID()}`,
        code,
        messageZh,
      })
      .catch((publishErr) => {
        console.error("排队轮次失败事件落盘失败", publishErr);
      });
  }

  async interruptTurn(turnId: string): Promise<{ threadId: string }> {
    for (const rec of this.activeByThread.values()) {
      if (rec.turnId === turnId) {
        await rec.interrupt();
        this.releaseSlot(rec.threadId);
        return { threadId: rec.threadId };
      }
    }
    throw new AppError("NOT_FOUND", `Turn ${turnId} 不存在或已结束`, 404);
  }

  /** 活跃回合查询（steering L2 前置校验）。 */
  getActive(threadId: string): { turnId: string } | null {
    const rec = this.activeByThread.get(threadId);
    return rec ? { turnId: rec.turnId } : null;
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
        this.releaseSlot(threadId);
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
        this.releaseSlot(threadId);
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
    this.pumpingThreads.clear();
    this.steerWindows.clear();
    this.pendingReleases.clear();
  }
}
