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
  ) {}

  async startBotTurn(
    ctx: TurnContext,
    bot: BotMeta,
  ): Promise<{ turnId: string; threadId: string }> {
    if (this.activeByThread.has(ctx.threadId)) {
      throw new AppError("THREAD_BUSY", "当前会话正在生成中，请稍后再试", 409);
    }

    const driver = this.driverHost.getDriver(bot.engine);
    if (!driver) {
      throw new AppError(
        "ENGINE_UNAVAILABLE",
        `未检测到 ${bot.engine} Driver`,
        503,
      );
    }

    const sink = (ev: RuntimeEvent) => {
      void this.hub.publish(ctx.threadId, ev).then(() => {
        if (ev.type === "approval.required") {
          this.broker.track(ev, driver);
        }
        if (ev.type === "turn.completed" || ev.type === "turn.failed") {
          this.activeByThread.delete(ctx.threadId);
        }
      });
    };

    const handle = await driver.startTurn(ctx, sink);
    this.activeByThread.set(ctx.threadId, {
      turnId: handle.turnId,
      threadId: ctx.threadId,
      interrupt: handle.interrupt,
    });

    return { turnId: handle.turnId, threadId: ctx.threadId };
  }

  async interruptTurn(turnId: string): Promise<void> {
    for (const rec of this.activeByThread.values()) {
      if (rec.turnId === turnId) {
        await rec.interrupt();
        this.activeByThread.delete(rec.threadId);
        return;
      }
    }
    throw new AppError("NOT_FOUND", `Turn ${turnId} 不存在或已结束`, 404);
  }
}