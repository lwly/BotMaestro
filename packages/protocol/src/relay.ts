import { z } from "zod";
import { BotMetaSchema, ProjectSchema, SessionMetaSchema, TargetTypeSchema, TeamMetaSchema } from "./api.js";
import { RuntimeEventSchema } from "./events.js";
import { SealedBoxSchema } from "./sealed-box.js";
import { SessionSummarySchema } from "./resources.js";

/**
 * Relay 信封协议（三端共享：harness RelayClient / relay-server / apps/mobile）。
 * 一切帧 = { v: 1, kind: ..., ... }，kind 点分小写；RPC method 蛇形小写。
 * 云端只透传 runtime 帧内的 RuntimeEvent，不解析不改写（TECH §3.2）。
 */

export const RELAY_PROTOCOL_VERSION = 1;

// ── 错误码（rpc.result.error / REST error body，全大写蛇形，message 中文） ──

export const RelayErrorCodeSchema = z.enum([
  "BUSY",
  "VALIDATION",
  "DEVICE_OFFLINE",
  "UNAUTHORIZED",
  "NOT_FOUND",
  "PAIRING_CODE_EXPIRED",
  "PAIRING_CODE_USED",
  "MOBILE_DENIED",
  "INTERNAL",
]);
export type RelayErrorCode = z.infer<typeof RelayErrorCodeSchema>;

export const RelayErrorSchema = z.object({
  code: RelayErrorCodeSchema,
  message: z.string(),
});
export type RelayError = z.infer<typeof RelayErrorSchema>;

// ── 令牌：32 字节 hex（64 字符） ─────────────────────────────────────

export const RelayTokenSchema = z.string().regex(/^[0-9a-f]{64}$/, "令牌须为 32 字节 hex");
export type RelayToken = z.infer<typeof RelayTokenSchema>;

// ── RPC 方法与参数/结果 ─────────────────────────────────────────────

export const RpcMethodSchema = z.enum([
  "bootstrap",
  "history",
  "send_message",
  "interrupt",
  "resolve_approval",
  "events.subscribe",
  "session.create",
  "unbind",
]);
export type RpcMethod = z.infer<typeof RpcMethodSchema>;

export const BootstrapParamsSchema = z.object({}).passthrough();
export type BootstrapParams = z.infer<typeof BootstrapParamsSchema>;

export const BootstrapResultSchema = z.object({
  device: z.object({
    name: z.string().min(1),
    version: z.string().min(1),
  }),
  projects: z.array(ProjectSchema),
  sessions: z.array(SessionSummarySchema),
  /** 目标对象清单（手机端「新建会话」选择 Bot/小队用）；旧电脑端缺省时为空数组兼容。 */
  bots: z.array(BotMetaSchema).optional(),
  teams: z.array(TeamMetaSchema).optional(),
});
export type BootstrapResult = z.infer<typeof BootstrapResultSchema>;

/** 手机端新建会话（session.create）：对象必须已存在于电脑端；name 缺省取对象名。 */
export const SessionCreateParamsSchema = z.object({
  projectId: z.string().min(1),
  targetType: TargetTypeSchema,
  targetId: z.string().min(1),
  name: z.string().max(100).optional(),
});
export type SessionCreateParams = z.infer<typeof SessionCreateParamsSchema>;

export const SessionCreateResultSchema = z.object({
  session: SessionMetaSchema,
});
export type SessionCreateResult = z.infer<typeof SessionCreateResultSchema>;

export const HistoryParamsSchema = z.object({
  sessionId: z.string().min(1),
  /** 分页游标：只返回 sseId 严格小于该值的历史行（sseId 为 per-session 单调数字串）。 */
  before: z.string().optional(),
  limit: z.number().int().positive().max(500).default(50),
});
export type HistoryParams = z.infer<typeof HistoryParamsSchema>;

/**
 * 历史行：runtime 事件行（含 sseId 游标）+ message 行（用户/Bot 消息原文，
 * 手机端渲染气泡需要；桌面端 transcript 中 message 与 runtime 两类行并存）。
 */
export const HistoryLineSchema = z.union([
  z.object({
    kind: z.literal("message"),
    role: z.enum(["user", "assistant", "system"]),
    text: z.string(),
    ts: z.string(),
  }),
  z.object({
    kind: z.literal("runtime"),
    sseId: z.string(),
    event: RuntimeEventSchema,
  }),
]);
export type HistoryLine = z.infer<typeof HistoryLineSchema>;

export const HistoryResultSchema = z.object({
  lines: z.array(HistoryLineSchema),
  /** 是否还有更早历史（分页用 before 继续拉取）。 */
  hasMore: z.boolean(),
});
export type HistoryResult = z.infer<typeof HistoryResultSchema>;

export const SendMessageParamsSchema = z.object({
  sessionId: z.string().min(1),
  text: z.string().min(1).max(1_048_576),
});
export type SendMessageParams = z.infer<typeof SendMessageParamsSchema>;

export const SendMessageResultSchema = z.object({
  turnId: z.string().min(1),
});
export type SendMessageResult = z.infer<typeof SendMessageResultSchema>;

export const InterruptParamsSchema = z.object({
  turnId: z.string().min(1),
});
export type InterruptParams = z.infer<typeof InterruptParamsSchema>;

export const InterruptResultSchema = z.object({
  ok: z.literal(true),
});
export type InterruptResult = z.infer<typeof InterruptResultSchema>;

/** 审批裁决：手机端只允许 allow_once | deny（allow_dir 留在桌面端，TECH §8 安全红线）。 */
export const ResolveApprovalParamsSchema = z.object({
  approvalId: z.string().min(1),
  decision: z.enum(["allow_once", "deny"]),
});
export type ResolveApprovalParams = z.infer<typeof ResolveApprovalParamsSchema>;

export const ResolveApprovalResultSchema = z.object({
  ok: z.literal(true),
});
export type ResolveApprovalResult = z.infer<typeof ResolveApprovalResultSchema>;

/** 断线补发：since 为各会话已收到的最大 sseId；电脑端比对 transcript 重放缺失段。 */
export const EventsSubscribeParamsSchema = z.object({
  since: z.record(z.string()).default({}),
});
export type EventsSubscribeParams = z.infer<typeof EventsSubscribeParamsSchema>;

export const EventsSubscribeResultSchema = z.object({
  ok: z.literal(true),
});
export type EventsSubscribeResult = z.infer<typeof EventsSubscribeResultSchema>;

// ── 配对 ────────────────────────────────────────────────────────────

export const PairingCodeSchema = z.string().regex(/^\d{6}$/, "配对码须为 6 位数字");
export type PairingCode = z.infer<typeof PairingCodeSchema>;

/**
 * QR payload：手机扫码解析后得到 claim 所需全部信息。
 * contentKey 只放在本机二维码里，pairing.created 上报云端时不要带。
 */
export const QrPayloadSchema = z.object({
  relayUrl: z.string().min(1),
  deviceId: z.string().min(1),
  code: PairingCodeSchema,
  contentKey: z.string().min(1).optional(),
});
export type QrPayload = z.infer<typeof QrPayloadSchema>;

// ── 信封帧（discriminated union on `kind`） ───────────────────────────

export const DesktopHelloFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("desktop.hello"),
  deviceId: z.string().min(1),
  deviceToken: RelayTokenSchema,
  deviceName: z.string().min(1).optional(),
});
export type DesktopHelloFrame = z.infer<typeof DesktopHelloFrameSchema>;

export const DesktopReadyFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("desktop.ready"),
  ok: z.boolean(),
  error: RelayErrorSchema.optional(),
});
export type DesktopReadyFrame = z.infer<typeof DesktopReadyFrameSchema>;

export const MobileHelloFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("mobile.hello"),
  token: RelayTokenSchema,
});
export type MobileHelloFrame = z.infer<typeof MobileHelloFrameSchema>;

export const MobileReadyFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("mobile.ready"),
  deviceId: z.string().min(1),
  deviceName: z.string().min(1),
  online: z.boolean(),
});
export type MobileReadyFrame = z.infer<typeof MobileReadyFrameSchema>;

export const RpcFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("rpc"),
  id: z.string().min(1),
  method: RpcMethodSchema,
  params: z.unknown(),
});
export type RpcFrame = z.infer<typeof RpcFrameSchema>;

export const RpcResultFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("rpc.result"),
  id: z.string(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: RelayErrorSchema.optional(),
});
export type RpcResultFrame = z.infer<typeof RpcResultFrameSchema>;

/**
 * runtime 透传帧。event 可以是明文 RuntimeEvent，或电脑/手机才能打开的密封盒。
 * relay 只按 kind 转发，不解密。
 */
export const RuntimeForwardFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("runtime"),
  deviceId: z.string().min(1),
  sessionId: z.string().min(1),
  sseId: z.string(),
  event: z.union([RuntimeEventSchema, SealedBoxSchema]),
});
export type RuntimeForwardFrame = z.infer<typeof RuntimeForwardFrameSchema>;

export const PresenceFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("presence"),
  deviceId: z.string().min(1),
  deviceName: z.string().min(1),
  online: z.boolean(),
});
export type PresenceFrame = z.infer<typeof PresenceFrameSchema>;

export const PairingCreatedFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("pairing.created"),
  code: PairingCodeSchema,
  /** ISO 时间；5 分钟过期。 */
  expiresAt: z.string().datetime(),
  qrPayload: QrPayloadSchema,
});
export type PairingCreatedFrame = z.infer<typeof PairingCreatedFrameSchema>;

export const PairingClaimedFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("pairing.claimed"),
  mobileId: z.string().min(1),
  deviceName: z.string().min(1),
});
export type PairingClaimedFrame = z.infer<typeof PairingClaimedFrameSchema>;

/** 手机解绑。电脑端据此丢掉这一部手机的内容密钥。 */
export const MobileUnboundFrameSchema = z.object({
  v: z.literal(RELAY_PROTOCOL_VERSION),
  kind: z.literal("mobile.unbound"),
  mobileId: z.string().min(1),
});
export type MobileUnboundFrame = z.infer<typeof MobileUnboundFrameSchema>;

// ── 手机访问控制分层（TECH v0.7 §5，M2-B；sealed-box 不动） ────────────
// 新增 RPC 端点默认不在白名单，显式加入才对手机可见。
// 「查看」档允许：读会话/历史/事件流（bootstrap、history、events.subscribe）。
// 「操作」档额外允许：发消息、中断、审批裁决、新建会话、解绑。
// 违规回 rpc.result.error code=MOBILE_DENIED。

export const MOBILE_VIEW_METHODS = ["bootstrap", "history", "events.subscribe"] as const satisfies readonly RpcMethod[];

export const MOBILE_OPERATE_METHODS = [
  "send_message",
  "interrupt",
  "resolve_approval",
  "session.create",
  "unbind",
] as const satisfies readonly RpcMethod[];

export const MOBILE_METHODS: ReadonlySet<RpcMethod> = new Set([
  ...MOBILE_VIEW_METHODS,
  ...MOBILE_OPERATE_METHODS,
]);

/** 设备权限档位：配对默认 view，升级 operate 需电脑端确认（M2-2 落库）。来源：api.js MobilePermSchema。 */
import type { MobilePerm } from "./api.js";
export type { MobilePerm };

/** 该设备权限档能否调用此方法；方法不在白名单一律拒绝。 */
export function mobileMethodAllowed(method: RpcMethod, perm: MobilePerm): boolean {
  if (!MOBILE_METHODS.has(method)) return false;
  if (perm === "operate") return true;
  return (MOBILE_VIEW_METHODS as readonly string[]).includes(method);
}

/**
 * 手机可见的通知帧 kind（runtime/presence/配对回执/解绑）。
 * 新增通知 kind 默认不可见，显式加入才推送。
 */
export const MOBILE_NOTIFICATIONS: ReadonlySet<string> = new Set([
  "runtime",
  "presence",
  "pairing.claimed",
  "mobile.unbound",
]);

/** 该通知帧 kind 是否对手机可见。 */
export function mobileNotificationVisible(kind: string): boolean {
  return MOBILE_NOTIFICATIONS.has(kind);
}

export const RelayEnvelopeSchema = z.discriminatedUnion("kind", [
  DesktopHelloFrameSchema,
  DesktopReadyFrameSchema,
  MobileHelloFrameSchema,
  MobileReadyFrameSchema,
  RpcFrameSchema,
  RpcResultFrameSchema,
  RuntimeForwardFrameSchema,
  PresenceFrameSchema,
  PairingCreatedFrameSchema,
  PairingClaimedFrameSchema,
  MobileUnboundFrameSchema,
]);
export type RelayEnvelope = z.infer<typeof RelayEnvelopeSchema>;

/** 去掉 v 字段（对联合类型分配）。 */
type WithoutV<T> = T extends { v: number } ? Omit<T, "v"> : never;

/** 构造帧的小工具：统一补 v:1。 */
export function makeRelayFrame<T extends WithoutV<RelayEnvelope>>(
  frame: T,
): T & { v: typeof RELAY_PROTOCOL_VERSION } {
  return { v: RELAY_PROTOCOL_VERSION, ...frame } as T & {
    v: typeof RELAY_PROTOCOL_VERSION;
  };
}

/** 解析一条 WSS 文本消息为信封帧；非法返回 null（云端/两端都静默丢弃）。 */
export function parseRelayFrame(raw: string): RelayEnvelope | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = RelayEnvelopeSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** 32 字节 hex 令牌（deviceToken / mobileToken 共用格式）。 */
export function looksLikeRelayToken(value: string): boolean {
  return RelayTokenSchema.safeParse(value).success;
}
