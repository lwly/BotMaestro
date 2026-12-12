import { z } from "zod";
import { EngineIdSchema } from "./common.js";

const baseEvent = {
  v: z.literal(1),
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  ts: z.string().datetime().optional(),
  /**
   * 幂等键（M4-2）：客户端据此对重放/补发流做语义级去重，只处理一次。
   * 由 EventHub.publish 按 dedupKeyOf 规则生成并落盘；缺失时为 undefined，
   * 客户端对无 dedupKey 的事件保持原有行为。
   */
  dedupKey: z.string().min(1).optional(),
};

export const TurnStartedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("turn.started"),
  botId: z.string().min(1),
  teamId: z.string().optional(),
  role: z.enum(["captain", "member"]).optional(),
  /** 出队启动关联（R7 持久化）：本回合由哪个排队占位 queueId 启动，恢复时据此判重。 */
  queuedId: z.string().min(1).optional(),
});
export type TurnStartedEvent = z.infer<typeof TurnStartedEventSchema>;

export const MessageDeltaEventSchema = z.object({
  ...baseEvent,
  type: z.literal("message.delta"),
  delta: z.string(),
  memberBotId: z.string().optional(),
});
export type MessageDeltaEvent = z.infer<typeof MessageDeltaEventSchema>;

export const ToolInvokedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("tool.invoked"),
  toolName: z.string().min(1),
  summary: z.string(),
  /** 完整入参（如未截断的命令/路径），UI 展开步骤时展示；缺省回退 summary。 */
  input: z.string().optional(),
  /** 工具执行输出（tool_result / aggregated_output），completed 更新时携带。 */
  output: z.string().optional(),
  /** 单步失败标记（exit_code != 0 或 tool_result is_error）。 */
  failed: z.boolean().optional(),
  exitCode: z.number().int().optional(),
  /** 同一步骤 started/completed 事件的关联键（driver 的 item.id / tool_use_id 等）。 */
  stepKey: z.string().min(1).optional(),
});
export type ToolInvokedEvent = z.infer<typeof ToolInvokedEventSchema>;

export const ApprovalKindSchema = z.enum(["command", "path", "diff"]);

export const ApprovalRequiredEventSchema = z.object({
  ...baseEvent,
  type: z.literal("approval.required"),
  approvalId: z.string().min(1),
  kind: ApprovalKindSchema,
  payload: z.record(z.unknown()),
});
export type ApprovalRequiredEvent = z.infer<typeof ApprovalRequiredEventSchema>;

export const ApprovalDecisionSchema = z.enum([
  "allow_once",
  "allow_dir",
  "deny",
]);
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;

export const ApprovalResolvedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("approval.resolved"),
  approvalId: z.string().min(1),
  decision: ApprovalDecisionSchema,
});
export type ApprovalResolvedEvent = z.infer<typeof ApprovalResolvedEventSchema>;

export const TurnCompletedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("turn.completed"),
});
export type TurnCompletedEvent = z.infer<typeof TurnCompletedEventSchema>;

export const TurnFailedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("turn.failed"),
  code: z.string(),
  messageZh: z.string(),
});
export type TurnFailedEvent = z.infer<typeof TurnFailedEventSchema>;

export const EngineUnavailableEventSchema = z.object({
  v: z.literal(1),
  type: z.literal("engine.unavailable"),
  engine: EngineIdSchema,
  reason: z.string(),
  threadId: z.string().optional(),
  turnId: z.string().optional(),
  dedupKey: z.string().min(1).optional(),
});
export type EngineUnavailableEvent = z.infer<typeof EngineUnavailableEventSchema>;

export const TeamMemberAssignedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("team.member.assigned"),
  memberBotId: z.string().min(1),
  brief: z.string(),
  teamId: z.string().min(1),
});
export type TeamMemberAssignedEvent = z.infer<typeof TeamMemberAssignedEventSchema>;

export const TeamMemberStartedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("team.member.started"),
  memberBotId: z.string().min(1),
  teamId: z.string().min(1),
});
export type TeamMemberStartedEvent = z.infer<typeof TeamMemberStartedEventSchema>;

export const TeamMemberCompletedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("team.member.completed"),
  memberBotId: z.string().min(1),
  teamId: z.string().min(1),
});
export type TeamMemberCompletedEvent = z.infer<
  typeof TeamMemberCompletedEventSchema
>;

export const TeamOrchestrationCompletedEventSchema = z.object({
  v: z.literal(1),
  type: z.literal("team.orchestration.completed"),
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  teamId: z.string().min(1),
  dedupKey: z.string().min(1).optional(),
});
export type TeamOrchestrationCompletedEvent = z.infer<
  typeof TeamOrchestrationCompletedEventSchema
>;

/** 编排失败、成员失败等系统说明。走事件中心，网页和手机会实时看到。 */
export const SystemNoteEventSchema = z.object({
  ...baseEvent,
  type: z.literal("system.note"),
  text: z.string().min(1),
});
export type SystemNoteEvent = z.infer<typeof SystemNoteEventSchema>;

/** 软提示（TECH §6.1）：回合连续 5 分钟无可见进展时发一次，不自动停止。 */
export const STALL_IDLE_MS = 300_000;

// ── M4-1 运行时状态恢复（R5/R6/R7） ────────────────────────────────────

/** 排队受理（R7）：同会话并发发送不再 409 拒绝，入队等待当前轮次结束自动启动。 */
export const TurnQueuedEventSchema = z.object({
  v: z.literal(1),
  type: z.literal("turn.queued"),
  threadId: z.string().min(1),
  /** 受理时可携带排队占位 turnId；出队启动后由 turn.started 接续真实 turnId。 */
  turnId: z.string().min(1).optional(),
  /** 排队深度（1 = 队首，当前轮次结束后最先启动）。 */
  position: z.number().int().positive(),
  dedupKey: z.string().min(1).optional(),
});
export type TurnQueuedEvent = z.infer<typeof TurnQueuedEventSchema>;

/** 运行轮次重启认领（R6）：harness 重启后按存活进程回挂 TurnManager 槽位时发布。 */
export const TurnReattachedEventSchema = z.object({
  ...baseEvent,
  type: z.literal("turn.reattached"),
});
export type TurnReattachedEvent = z.infer<typeof TurnReattachedEventSchema>;

/** 审批 pending 恢复（R5）：broker.load() 从落盘恢复未决审批时发布。 */
export const ApprovalRecoveredEventSchema = z.object({
  ...baseEvent,
  type: z.literal("approval.recovered"),
  approvalId: z.string().min(1),
});
export type ApprovalRecoveredEvent = z.infer<typeof ApprovalRecoveredEventSchema>;

export const TurnStalledEventSchema = z.object({
  ...baseEvent,
  type: z.literal("turn.stalled"),
  /** 已无进展的毫秒数（≥ STALL_IDLE_MS） */
  idleMs: z.number().int().nonnegative(),
});
export type TurnStalledEvent = z.infer<typeof TurnStalledEventSchema>;

export const RuntimeEventSchema = z.discriminatedUnion("type", [
  TurnStartedEventSchema,
  MessageDeltaEventSchema,
  ToolInvokedEventSchema,
  ApprovalRequiredEventSchema,
  ApprovalResolvedEventSchema,
  TurnCompletedEventSchema,
  TurnFailedEventSchema,
  EngineUnavailableEventSchema,
  TeamMemberAssignedEventSchema,
  TeamMemberStartedEventSchema,
  TeamMemberCompletedEventSchema,
  TeamOrchestrationCompletedEventSchema,
  SystemNoteEventSchema,
  TurnStalledEventSchema,
  TurnQueuedEventSchema,
  TurnReattachedEventSchema,
  ApprovalRecoveredEventSchema,
]);
export type RuntimeEvent = z.infer<typeof RuntimeEventSchema>;

/** SSE payload: runtime envelope with monotonic id assigned by Harness. */
export const SseRuntimeEventSchema = RuntimeEventSchema.and(
  z.object({ sseId: z.string().min(1) }),
);
export type SseRuntimeEvent = z.infer<typeof SseRuntimeEventSchema>;

export function parseRuntimeEventLine(line: string): RuntimeEvent {
  const json = JSON.parse(line) as unknown;
  return RuntimeEventSchema.parse(json);
}

// ── M4-2 事件幂等键 ─────────────────────────────────────────────────────

/**
 * 事件幂等键（M4-2）：稳定组合 `threadId:turnId:type:seq`。
 *
 * 规则：
 * - seq 为事件在 thread 内的单调序号（即 SSE sseId 的数值）；
 * - threadId / turnId / type 任一缺失、或 seq 非正整数时返回 undefined
 *   （调用方不强造键，客户端对无键事件保持原有行为）；
 * - 同一语义事件无论经实时推送、SSE 重放还是 relay 补发到达，键值一致。
 */
export function dedupKeyOf(
  threadId: string,
  turnId: string,
  type: string,
  seq: number | string,
): string | undefined {
  if (!threadId || !turnId || !type) return undefined;
  const n =
    typeof seq === "number" ? seq : Number.parseInt(seq, 10);
  if (!Number.isSafeInteger(n) || n <= 0) return undefined;
  return `${threadId}:${turnId}:${type}:${n}`;
}
// ── steering L1 unsettled 窗口（TECH §7；阈值按引擎实测调整） ──────────
/** 插话写出后 ≤30s 未答复：视为引擎仍在工作，回合结束判定延后。 */
export const STEER_UNSETTLED_ANSWER_MS = 30_000;
/** 插话后的答复回合结束 ≤3s 内：仍视为在工作（release 宽限）。 */
export const STEER_SETTLE_GRACE_MS = 3_000;
