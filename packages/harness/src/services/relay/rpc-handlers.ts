import {
  EventsSubscribeParamsSchema,
  HistoryParamsSchema,
  ResolveApprovalParamsSchema,
  SendMessageParamsSchema,
  SessionCreateParamsSchema,
  type HistoryLine,
  type HistoryResult,
  type RpcMethod,
  type RuntimeEvent,
  type SessionMeta,
  type SessionSummary,
} from "@botmaestro/protocol";
import { HARNESS_VERSION } from "../../config.js";
import type { AppContext } from "../../app-context.js";
import { AppError } from "../../http/middleware/error-handler.js";

/** 单会话断线补发上限（U4）：超出只补最近 500 条。 */
const REPLAY_CAP = 500;

/**
 * RPC → 本地服务映射（TECH §3.3）。
 * 一切执行留在电脑端 Harness 本机：审批裁决走 PermissionBroker，CLI spawn 走 TurnManager。
 */
export class RpcHandlers {
  constructor(
    private readonly ctx: AppContext,
    private readonly forwardRuntime: (
      sessionId: string,
      sseId: string,
      event: RuntimeEvent,
    ) => void,
  ) {}

  async handle(method: RpcMethod, params: unknown): Promise<unknown> {
    switch (method) {
      case "bootstrap":
        return this.bootstrap();
      case "history":
        return this.history(params);
      case "send_message":
        return this.sendMessage(params);
      case "interrupt":
        return this.interrupt(params);
      case "resolve_approval":
        return this.resolveApproval(params);
      case "events.subscribe":
        return this.eventsSubscribe(params);
      case "session.create":
        return this.sessionCreate(params);
    }
  }

  /** 设备信息 + 全部项目与会话列表（含 target 内联与 preview）+ Bot/小队清单（新建会话选目标用）。 */
  private async bootstrap(): Promise<unknown> {
    const projects = this.ctx.projects.list();
    const sessions: SessionSummary[] = [];
    for (const project of projects) {
      const list = await this.ctx.projects.sessions(project.id);
      sessions.push(...list.sessions);
    }
    return {
      device: {
        name: this.ctx.config.relayDeviceName,
        version: HARNESS_VERSION,
      },
      projects,
      sessions,
      bots: this.ctx.registry.listBots(),
      teams: this.ctx.registry.listTeams(),
    };
  }

  /** 手机端新建会话：复用电脑端 SessionService.create（projectId/target 校验、id 生成一致）。 */
  private async sessionCreate(params: unknown): Promise<{ session: SessionMeta }> {
    const input = SessionCreateParamsSchema.parse(params);
    const session = await this.ctx.sessions.create(input.projectId, {
      targetType: input.targetType,
      targetId: input.targetId,
      ...(input.name ? { name: input.name } : {}),
    });
    return { session };
  }

  /**
   * 历史拉取（倒序分页）：transcript 里 message 行与 runtime 行并存，
   * 一并返回以渲染用户气泡与 Bot 事件（sseId 游标只存在于 runtime 行）。
   */
  private async history(params: unknown): Promise<HistoryResult> {
    const input = HistoryParamsSchema.parse(params);
    this.ctx.registry.requireSession(input.sessionId);
    const lines = await this.ctx.transcripts.readAll(input.sessionId);

    const before = input.before ? Number.parseInt(input.before, 10) : null;
    const eligible: HistoryLine[] = [];
    for (const line of lines) {
      if (line.kind === "message") {
        eligible.push({ kind: "message", role: line.role, text: line.text, ts: line.ts });
        continue;
      }
      if (line.kind === "runtime") {
        const id = Number.parseInt(line.sseId, 10);
        if (before !== null && Number.isFinite(id) && id >= before) continue;
        eligible.push({ kind: "runtime", sseId: line.sseId, event: line.event });
      }
    }

    const total = eligible.length;
    const slice = total > input.limit ? eligible.slice(total - input.limit) : eligible;
    return { lines: slice, hasMore: total > slice.length };
  }

  /** 忙时（同会话生成中）由 relay-client 统一映射 THREAD_BUSY → BUSY。 */
  private async sendMessage(params: unknown): Promise<{ turnId: string }> {
    const input = SendMessageParamsSchema.parse(params);
    const result = await this.ctx.chat.sendMessage(input.sessionId, { text: input.text });
    return { turnId: result.turnId };
  }

  private async interrupt(params: unknown): Promise<{ ok: true }> {
    const input = (params as { turnId?: unknown }) ?? {};
    if (typeof input.turnId !== "string" || !input.turnId) {
      throw new AppError("VALIDATION", "turnId 不能为空", 400);
    }
    const { threadId } = await this.ctx.turns.interruptTurn(input.turnId);
    if (threadId.startsWith("team:")) {
      this.ctx.orchestrator.abortThread(threadId);
    }
    return { ok: true };
  }

  /** 手机端仅 allow_once | deny（schema 已约束）；裁决在电脑端 Broker 完成。 */
  private async resolveApproval(params: unknown): Promise<{ ok: true }> {
    const input = ResolveApprovalParamsSchema.parse(params);
    await this.ctx.broker.resolve(input.approvalId, input.decision);
    return { ok: true };
  }

  /**
   * 断线补发：比对 since，逐会话从 transcript 重放缺失段（按原 sseId），
   * 之后进入实时流（实时流由 EventForwarder 负责）。
   */
  private async eventsSubscribe(params: unknown): Promise<{ ok: true }> {
    const input = EventsSubscribeParamsSchema.parse(params);
    for (const [sessionId, sinceId] of Object.entries(input.since)) {
      try {
        this.ctx.registry.requireSession(sessionId);
      } catch {
        continue; // 会话已删除的跳过
      }
      // 用完整 runtime 序号水位校准 hub 计数器（避免进程重启后 sseId 回退）
      const all = await this.ctx.transcripts.readRuntimeSince(sessionId, undefined);
      this.ctx.hub.hydrateSeqFromStore(
        sessionId,
        all.map((r) => ({ sseId: r.sseId })),
      );

      const missing = await this.ctx.transcripts.readRuntimeSince(sessionId, sinceId);
      const capped = missing.length > REPLAY_CAP ? missing.slice(-REPLAY_CAP) : missing;
      for (const row of capped) {
        this.forwardRuntime(sessionId, row.sseId, row.event);
      }
    }
    return { ok: true };
  }
}
