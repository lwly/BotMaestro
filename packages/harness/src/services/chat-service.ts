import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SendMessageRequestSchema } from "@botmaestro/protocol";
import type { OutboxEntry, SessionMeta } from "@botmaestro/protocol";
import { OutboxStore } from "../persistence/outbox-store.js";
import { attachMcpConfigDir, buildBotSessionTurnContext } from "../domain/turn-context.js";
import { CapabilityStore } from "../persistence/capability-store.js";
import { withTranscriptHistory } from "../domain/transcript-history.js";
import { titleFromMessage } from "../domain/session-title.js";
import type { Registry } from "../domain/registry.js";
import { saveUploads } from "../persistence/uploads.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import type { EventHub } from "../events/event-hub.js";
import type { TeamOrchestrator } from "../runtime/team-orchestrator.js";
import type { DriverHost } from "../runtime/driver-host.js";
import type { TurnManager } from "../runtime/turn-manager.js";
import type { TaskService } from "./task-service.js";
import { AppError } from "../http/middleware/error-handler.js";
import { existsSync } from "node:fs";
import type { PersistedQueuedMessage, QueueStore } from "../persistence/queue-store.js";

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
  /** M5-1：任务服务（AppContext 后置注入，见 setTaskService）。 */
  private tasks?: TaskService;
  /** M5-1 task-turn 钩子的 hub 监听取消函数。 */
  private lifecycleUnsub?: () => void;

  constructor(
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    private readonly turns: TurnManager,
    private readonly orchestrator: TeamOrchestrator,
    private readonly dataDir: string,
    private readonly drivers?: DriverHost,
    private readonly hub?: EventHub,
    private readonly queueStore?: QueueStore,
  ) {
    this.outbox = new OutboxStore(dataDir);
  }

  /**
   * M5-1 注入 TaskService（AppContext 构造顺序：ChatService 先于 TaskService）。
   * 注入即挂 task-turn 钩子：宿主会话回合完成后，running 任务自动 move→review。
   * turn.failed 不自动流转——保留 running 现场，便于排查后重试。
   */
  setTaskService(tasks: TaskService): void {
    this.tasks = tasks;
    if (!this.hub || this.lifecycleUnsub) return;
    this.lifecycleUnsub = this.hub.tap((ev) => {
      if (ev.type !== "turn.completed") return;
      const task = tasks.findBySession(ev.threadId);
      if (!task || task.status !== "running") return;
      void tasks
        .move(task.id, "review", "回合完成自动送评审（M5-1 task-turn 钩子）")
        .catch((err) => console.warn("任务自动送评审失败", err));
    });
  }

  /** 释放 task-turn 钩子监听（AppContext.shutdown 调用）。 */
  dispose(): void {
    this.lifecycleUnsub?.();
    this.lifecycleUnsub = undefined;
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
   * 重启恢复（R7 持久化）：重放 queue.jsonl 中仍未终态的排队消息，
   * 按 enqueuedAt 顺序重排队（复用原 queueId / messageId，transcript 不重写）。
   *
   * 判重口径：transcript 中已存在
   *   - turn.started 且 queuedId == entry.queueId（崩溃前已出队启动），或
   *   - turn.failed 且 turnId == entry.queueId（已取消 / 启动失败）
   * 则视为已终态直接丢弃——op 日志的 del 行可能因崩溃丢失，transcript 是权威。
   * 会话已删除的条目同样丢弃。恢复结束后 compact 压实日志。
   */
  async recoverQueuedMessages(): Promise<{ recovered: number; dropped: number }> {
    if (!this.queueStore) return { recovered: 0, dropped: 0 };
    const entries = await this.queueStore.load();
    if (entries.length === 0) return { recovered: 0, dropped: 0 };

    let recovered = 0;
    let dropped = 0;
    const survivors: PersistedQueuedMessage[] = [];
    for (const entry of entries) {
      const session = this.registry.getSession(entry.sessionId);
      if (!session) {
        console.warn(`排队恢复丢弃：会话 ${entry.sessionId} 已删除（${entry.queueId}）`);
        dropped++;
        continue;
      }
      if (await this.isQueuedEntrySettled(entry)) {
        dropped++;
        continue;
      }
      try {
        await this.redispatchQueuedEntry(session, entry);
        survivors.push(entry);
        recovered++;
      } catch (err) {
        console.error(`排队恢复失败（${entry.queueId}）`, err);
        await this.hub
          ?.publish(entry.sessionId, {
            v: 1,
            type: "turn.failed",
            threadId: entry.sessionId,
            turnId: entry.queueId,
            code: "QUEUE_RECOVERY_FAILED",
            messageZh: `排队消息恢复失败：${err instanceof Error ? err.message : String(err)}`,
          })
          .catch(() => {});
        dropped++;
      }
    }
    // 压实日志：survivor 在重排队时已重复 add，这里重写为仅存活集合
    await this.queueStore.compact(survivors).catch((err) => {
      console.error("排队日志压实失败", err);
    });
    return { recovered, dropped };
  }

  /** transcript 判重：queueId 已有启动关联或终态事件。 */
  private async isQueuedEntrySettled(entry: PersistedQueuedMessage): Promise<boolean> {
    try {
      const lines = await this.transcripts.readAll(entry.sessionId);
      for (const line of lines) {
        if (line.kind !== "runtime") continue;
        const ev = line.event;
        if (ev.type === "turn.started" && ev.queuedId === entry.queueId) return true;
        if (ev.type === "turn.failed" && ev.turnId === entry.queueId) return true;
      }
    } catch (err) {
      console.warn(`排队恢复判重读取失败（${entry.queueId}），按未终态处理`, err);
    }
    return false;
  }

  /**
   * 重建排队消息的 turn 输入：与 dispatch 同一构造路径，但
   * 不重写 transcript 用户行（受理时已落盘）、不重存图片（uploads 已在）、
   * 复用原 messageId（transcript 历史排除口径一致）与原 queueId（关联不断）。
   */
  private async redispatchQueuedEntry(
    session: SessionMeta,
    entry: PersistedQueuedMessage,
  ): Promise<void> {
    const extra = {
      ...(entry.skillIds?.length ? { skillIds: entry.skillIds } : {}),
      ...(entry.mcpServerIds?.length ? { mcpServerIds: entry.mcpServerIds } : {}),
    };
    const imagePaths = entry.imagePaths?.filter((p) => existsSync(p));

    if (session.targetType === "team") {
      await this.orchestrator.runTeamTurn(session, entry.text, undefined, extra, {
        queueId: entry.queueId,
        messageId: entry.messageId,
        ...(imagePaths?.length ? { imagePaths } : {}),
      });
      return;
    }

    const bot = this.registry.requireBot(session.targetId);
    const caps = await new CapabilityStore(this.dataDir).snapshot();
    const hostTask = session.taskHostOf ? this.tasks?.find(session.taskHostOf) : undefined;
    let taskWorkspaceDir: string | undefined;
    if (
      hostTask &&
      hostTask.status !== "done" &&
      hostTask.status !== "discarded" &&
      hostTask.workspace?.kind === "worktree"
    ) {
      taskWorkspaceDir = hostTask.workspace.dir;
    }
    const ctx = attachMcpConfigDir(
      buildBotSessionTurnContext(this.registry, session, entry.text, caps, extra, taskWorkspaceDir),
      this.dataDir,
    );
    if (imagePaths?.length) {
      ctx.imagePaths = imagePaths;
    }
    const input = {
      threadId: ctx.threadId,
      resolve: () =>
        withTranscriptHistory(this.transcripts, ctx, { excludeMessageId: entry.messageId }),
    };
    const { enqueuedAt: _enqueuedAt, queueId, ...persistRest } = entry;
    await this.turns.startBotTurn(input, bot, {
      queue: true,
      queueId,
      persist: persistRest,
      forceQueue: true,
    });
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
    const session = await this.autoTitle(this.registry.requireSession(sessionId), payload.text);

    const extra = {
      skillIds: payload.skillIds,
      mcpServerIds: payload.mcpServerIds,
    };

    if (session.targetType === "team") {
      return this.orchestrator.runTeamTurn(session, payload.text, payload.images, extra);
    }

    const bot = this.registry.requireBot(session.targetId);
    const caps = await new CapabilityStore(this.dataDir).snapshot();
    // M5-1 任务驱动执行：派发前按 taskHostOf 反查任务，宿主会话的回合 cwd
    // 优先注入任务 worktree（turn-context 内再回落 session.cwd → project → bot）。
    const hostTask = session.taskHostOf ? this.tasks?.find(session.taskHostOf) : undefined;
    let taskWorkspaceDir: string | undefined;
    if (
      hostTask &&
      hostTask.status !== "done" &&
      hostTask.status !== "discarded" &&
      hostTask.workspace?.kind === "worktree"
    ) {
      taskWorkspaceDir = hostTask.workspace.dir;
    }
    const ctx = attachMcpConfigDir(
      buildBotSessionTurnContext(this.registry, session, payload.text, caps, extra, taskWorkspaceDir),
      this.dataDir,
    );
    if (payload.images?.length) {
      ctx.images = payload.images;
      ctx.imagePaths = await saveUploads(this.dataDir, ctx.threadId, payload.images);
    }
    const messageId = randomUUID();
    const input = {
      threadId: ctx.threadId,
      resolve: () =>
        withTranscriptHistory(this.transcripts, ctx, { excludeMessageId: messageId }),
    };

    await this.transcripts.append(ctx.threadId, {
      kind: "message",
      role: "user",
      text: payload.text,
      ts: new Date().toISOString(),
      messageId,
      ...(payload.images?.length ? { images: payload.images } : {}),
    });

    // M4-1 R7：用户消息入口开启排队——同会话生成中受理入队而非 409 拒绝；
    // persist 载荷随受理落盘，harness 重启后可按 queueId 恢复重排队
    let result;
    try {
      result = await this.turns.startBotTurn(input, bot, {
        queue: true,
        persist: {
          sessionId: ctx.threadId,
          messageId,
          text: payload.text,
          ...(ctx.imagePaths?.length ? { imagePaths: ctx.imagePaths } : {}),
          ...(payload.skillIds?.length ? { skillIds: payload.skillIds } : {}),
          ...(payload.mcpServerIds?.length ? { mcpServerIds: payload.mcpServerIds } : {}),
        },
      });
    } catch (err) {
      await this.publishStartFailure(ctx.threadId, err);
      throw err;
    }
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
   * 自动标题：会话仍用默认名（= 对象名）且尚无用户消息时，以首句摘要重命名。
   * 用户手动改过名、任务宿主会话、无可用文字（纯图片）时保持原名；改名失败不影响发送。
   */
  private async autoTitle(session: SessionMeta, text: string): Promise<SessionMeta> {
    if (session.taskHostOf) return session;
    const title = titleFromMessage(text);
    if (!title) return session;
    try {
      const target = this.registry.requireTarget(session.targetType, session.targetId);
      if (session.name !== target.name || title === session.name) return session;
      const lines = await this.transcripts.readAll(session.id);
      if (lines.some((l) => l.kind === "message" && l.role === "user")) return session;
      return await this.registry.patchSession(this.dataDir, session.id, { name: title });
    } catch (err) {
      // 改名是锦上添花：失败不阻断发送，对象缺失等错误交给后续派发统一报
      console.warn("会话自动标题失败", err);
      return session;
    }
  }

  private async publishStartFailure(threadId: string, err: unknown): Promise<void> {
    if (!this.hub) return;
    const messageZh =
      err instanceof AppError
        ? err.message
        : `消息启动失败：${err instanceof Error ? err.message : String(err)}`;
    const code = err instanceof AppError ? err.code : "TURN_START_FAILED";
    await this.hub
      .publish(threadId, {
        v: 1,
        type: "turn.failed",
        threadId,
        turnId: `failed-${randomUUID()}`,
        code,
        messageZh,
      })
      .catch((publishErr) => {
        console.error("消息启动失败事件落盘失败", publishErr);
      });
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
