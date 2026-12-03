import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SendMessageRequestSchema } from "@botmaestro/protocol";
import type { OutboxEntry } from "@botmaestro/protocol";
import { OutboxStore } from "../persistence/outbox-store.js";
import { attachMcpConfigDir, buildBotSessionTurnContext } from "../domain/turn-context.js";
import { CapabilityStore } from "../persistence/capability-store.js";
import { withTranscriptHistory } from "../domain/transcript-history.js";
import type { Registry } from "../domain/registry.js";
import { saveUploads } from "../persistence/uploads.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import type { EventHub } from "../events/event-hub.js";
import type { TeamOrchestrator } from "../runtime/team-orchestrator.js";
import type { DriverHost } from "../runtime/driver-host.js";
import type { TurnManager } from "../runtime/turn-manager.js";
import { AppError } from "../http/middleware/error-handler.js";

export type SendMessageResult =
  | { turnId: string; threadId: string; status: "started"; ref: string }
  | {
      turnId: string;
      threadId: string;
      status: "queued";
      /** 排队深度（1 = 队首，当前轮次结束后最先启动）。 */
      queuePosition: number;
      ref: string;
    };

export class ChatService {
  private readonly outbox: OutboxStore;

  constructor(
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    private readonly turns: TurnManager,
    private readonly orchestrator: TeamOrchestrator,
    private readonly dataDir: string,
    private readonly drivers?: DriverHost,
    private readonly hub?: EventHub,
  ) {
    this.outbox = new OutboxStore(dataDir);
  }

  /**
   * 统一消息入口（Bot 与小队）：按 session.targetType 分派。
   * threadId ≡ sessionId；Bot 与小队两会话天然互不串线。
   *
   * 发送可靠性三段式（TECH §6.1）：落盘 out（含 ref）→ 送达 → receipt 追加；
   * 明确 session-not-found 记 undelivered（允许同 ref 重试）；
   * 其它失败记 pending（断连不自动重发）。
   */
  async sendMessage(
    sessionId: string,
    body: unknown,
    ref: string = randomUUID(),
  ): Promise<SendMessageResult> {
    const payload = SendMessageRequestSchema.parse(body);
    const track = async (status: OutboxEntry["status"], error?: string): Promise<void> => {
      await this.outbox
        .append({ ref, sessionId, text: payload.text, status, ts: new Date().toISOString(), ...(error ? { error } : {}) })
        .catch(() => {});
    };
    await track("out");
    try {
      const result = await this.dispatch(sessionId, payload);
      await track("receipt");
      return { ...result, ref };
    } catch (err) {
      if (err instanceof AppError && err.code === "NOT_FOUND") {
        // 明确 session-not-found：记 undelivered，允许同 ref 重试
        await track("undelivered", err.message);
      } else {
        // 断连/超时/限流等：保留 pending，不自动重发
        await track("pending", err instanceof Error ? err.message : String(err));
      }
      throw err;
    }
  }

  /** 同 ref 重试 undelivered 消息；仅 undelivered 允许。 */
  async retryUndelivered(sessionId: string, ref: string): Promise<SendMessageResult> {
    const entries = await this.outbox.latestByRef(sessionId);
    const entry = entries.find((e) => e.ref === ref);
    if (!entry) {
      throw new AppError("NOT_FOUND", `未找到 ref ${ref} 的发送记录`, 404);
    }
    if (entry.status !== "undelivered") {
      throw new AppError("VALIDATION", `仅明确未送达（undelivered）的消息可重试，当前状态：${entry.status}`, 400);
    }
    return this.sendMessage(sessionId, { text: entry.text }, ref);
  }

  async listUndelivered(sessionId: string): Promise<OutboxEntry[]> {
    const latest = await this.outbox.latestByRef(sessionId);
    return latest.filter((e) => e.status === "undelivered");
  }

  /**
   * 插话入口（TECH §7 三级退化）：
   * L1 真插话——capabilities.steer 且 driver 实现 steer()；引擎拒绝记
   * steer-refused 并不降级重试。
   * L2 打断并发送——interrupt 后等回合结束（上限 20s）再常规发送；超时降级为
   * 普通中断 + 提示（文本不自动发出）。
   * L3 普通中断——现状 interruptTurn 不变。
   */
  async steer(
    sessionId: string,
    body: { text?: unknown },
  ): Promise<
    | { mode: "steered"; turnId: string }
    | { mode: "steer-refused"; turnId: string }
    | { mode: "interrupted-and-sent"; turnId: string; newTurnId: string }
    | { mode: "interrupted-timeout"; turnId: string; note: string }
  > {
    if (typeof body.text !== "string" || !body.text.trim()) {
      throw new AppError("VALIDATION", "text 不能为空", 400);
    }
    const text = body.text;
    const session = this.registry.requireSession(sessionId);
    const active = this.turns.getActive(sessionId);
    if (!active) {
      throw new AppError("NOT_FOUND", "当前没有进行中的回合，直接发送即可", 404);
    }

    // L1：引擎真插话
    const engine =
      session.targetType === "team" ? undefined : this.registry.requireBot(session.targetId).engine;
    const driver = engine ? this.drivers?.getDriver(engine) : undefined;
    if (driver?.capabilities.steer && driver.steer) {
      const result = await driver.steer(active.turnId, text);
      if (result === "refused") {
        // 引擎拒绝（如回合已换）：记 steer-refused，不降级重试（TECH §7 红线）
        const ref = randomUUID();
        await this.hub
          ?.publish(sessionId, {
            v: 1,
            type: "system.note",
            threadId: sessionId,
            turnId: active.turnId,
            text: `steer-refused:${ref} 引擎拒绝插话（回合可能已切换），本次未降级重发`,
          })
          .catch(() => {});
        return { mode: "steer-refused", turnId: active.turnId };
      }
      // 写出成功：进入 unsettled 窗口（≤30s 未答复 / 结束 ≤3s 宽限）
      this.turns.markSteered(active.turnId);
      return { mode: "steered", turnId: active.turnId };
    }

    // L2：打断并发送（所有引擎）
    await this.turns.interruptTurn(active.turnId);
    if (session.targetType === "team") {
      this.orchestrator.abortThread(sessionId);
    }
    const settled = await this.turns.waitTurnEnd(active.turnId, 20_000);
    if (!settled) {
      return {
        mode: "interrupted-timeout",
        turnId: active.turnId,
        note: "已发出中断但回合未在 20s 内结束，文本未自动发送；请稍后直接重发",
      };
    }
    const sent = await this.sendMessage(sessionId, { text });
    return { mode: "interrupted-and-sent", turnId: active.turnId, newTurnId: sent.turnId };
  }

  private async dispatch(
    sessionId: string,
    payload: z.infer<typeof SendMessageRequestSchema>,
  ): Promise<
    | { turnId: string; threadId: string; status: "started" }
    | { turnId: string; threadId: string; status: "queued"; queuePosition: number }
  > {
    const session = this.registry.requireSession(sessionId);

    const extra = {
      skillIds: payload.skillIds,
      mcpServerIds: payload.mcpServerIds,
    };

    if (session.targetType === "team") {
      const teamResult = await this.orchestrator.runTeamTurn(session, payload.text, payload.images, extra);
      return { ...teamResult, status: "started" as const };
    }

    const bot = this.registry.requireBot(session.targetId);
    const caps = await new CapabilityStore(this.dataDir).snapshot();
    const ctx = attachMcpConfigDir(
      buildBotSessionTurnContext(this.registry, session, payload.text, caps, extra),
      this.dataDir,
    );
    if (payload.images?.length) {
      ctx.images = payload.images;
      ctx.imagePaths = await saveUploads(this.dataDir, ctx.threadId, payload.images);
    }
    const withHistory = await withTranscriptHistory(this.transcripts, ctx);

    await this.transcripts.append(ctx.threadId, {
      kind: "message",
      role: "user",
      text: payload.text,
      ts: new Date().toISOString(),
      ...(payload.images?.length ? { images: payload.images } : {}),
    });

    // M4-1 R7：用户消息入口开启排队——同会话生成中受理入队而非 409 拒绝
    const result = await this.turns.startBotTurn(withHistory, bot, { queue: true });
    if (result.status === "queued") {
      return {
        turnId: result.turnId,
        threadId: result.threadId,
        status: "queued",
        queuePosition: result.queuePosition,
      };
    }
    return { turnId: result.turnId, threadId: result.threadId, status: "started" };
  }

  /**
   * HTTP 与 relay RPC 共用。threadId 就是 sessionId（v0.6 起不含 `team:`）。
   * 小队会话要同时停掉编排器，否则当前成员结束后还会派下一个。
   */
  async interruptTurn(turnId: string): Promise<{ threadId: string }> {
    const { threadId } = await this.turns.interruptTurn(turnId);
    if (this.registry.getSession(threadId)?.targetType === "team") {
      this.orchestrator.abortThread(threadId);
    }
    return { threadId };
  }
}
