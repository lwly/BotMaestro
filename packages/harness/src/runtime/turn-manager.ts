import type { RuntimeEvent } from "@botmaestro/protocol";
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