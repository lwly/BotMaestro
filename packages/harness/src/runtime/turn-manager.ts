import { STEER_SETTLE_GRACE_MS, STEER_UNSETTLED_ANSWER_MS, type RuntimeEvent } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";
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

export class TurnManager {
  private readonly activeByThread = new Map<string, ActiveTurn>();
  /** L1 steering unsettled 窗口（TECH §7）：turnId → 窗口截止时间。 */
  private readonly steerWindows = new Map<string, number>();
  /** 已排定的延迟释放（去重）。 */
  private readonly pendingReleases = new Set<string>();

  constructor(
    private readonly driverHost: DriverHost,
    private readonly hub: EventHub,
    private readonly broker: PermissionBroker,
    private readonly maxGlobalActiveTurns: number,
  ) {}

  async startBotTurn(
    ctx: TurnContext,
    bot: BotMeta,
  ): Promise<{ turnId: string; threadId: string }> {
    if (this.activeByThread.has(ctx.threadId)) {
      throw new AppError("THREAD_BUSY", "当前会话正在生成中，请稍后再试", 409);
    }
    if (this.activeByThread.size >= this.maxGlobalActiveTurns) {
      throw new AppError("TOO_MANY_TURNS", "并发生成过多，请稍后再试", 429);
    }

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
        // L1 unsettled 窗口（TECH §7）：插话写出后 ≤30s 未答复、或答复回合结束
        // ≤3s 内均视为仍在工作——窗口内的结束事件延迟宽限后才释放会话槽位。
        const windowUntil = this.steerWindows.get(tid);
        if (windowUntil !== undefined && Date.now() < windowUntil) {
          this.scheduleDelayedRelease(ctx.threadId, tid);
          return;
        }
        this.steerWindows.delete(tid);
        this.activeByThread.delete(ctx.threadId);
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
      return { turnId: handle.turnId, threadId: ctx.threadId };
    } catch (err) {
      this.activeByThread.delete(ctx.threadId);
      throw err;
    }
  }

  async interruptTurn(turnId: string): Promise<{ threadId: string }> {
    for (const rec of this.activeByThread.values()) {
      if (rec.turnId === turnId) {
        await rec.interrupt();
        this.activeByThread.delete(rec.threadId);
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
   * L1 插话已写出（TECH §7）：进入 unsettled 窗口（≤30s 未答复视为仍在工作）。
   * 窗口内的回合结束事件延迟宽限后才释放会话槽位。
   */
  markSteered(turnId: string): void {
    this.steerWindows.set(turnId, Date.now() + STEER_UNSETTLED_ANSWER_MS);
  }

  private scheduleDelayedRelease(threadId: string, turnId: string): void {
    if (this.pendingReleases.has(turnId)) return;
    this.pendingReleases.add(turnId);
    const timer = setTimeout(() => {
      this.pendingReleases.delete(turnId);
      this.steerWindows.delete(turnId);
      this.activeByThread.delete(threadId);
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

  async cancelAll(): Promise<void> {
    const jobs = [...this.activeByThread.values()].map(async (rec) => {
      try {
        await rec.interrupt();
      } catch {
        /* 进程退出中 */
      }
      this.activeByThread.delete(rec.threadId);
    });
    await Promise.all(jobs);
  }
}