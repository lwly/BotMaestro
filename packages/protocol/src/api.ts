import { z } from "zod";
import { EngineIdSchema, ImageAttachmentSchema } from "./common.js";
import { ApprovalDecisionSchema } from "./events.js";

export { ApprovalDecisionSchema };

/** 引擎能力声明（TECH v0.7 §0/§1.3）：UI/编排层只查声明，禁止引擎名分支。 */
export const EngineCapabilitiesSchema = z.object({
  usageProbe: z.boolean(),
  accounts: z.boolean(),
  steer: z.boolean(),
  interruptSettle: z.boolean(),
});
export type EngineCapabilities = z.infer<typeof EngineCapabilitiesSchema>;

export const ProbeResultSchema = z.object({
  engine: EngineIdSchema,
  installed: z.boolean(),
  version: z.string().nullable(),
  loggedIn: z.boolean().nullable(),
  detail: z.string().optional(),
  /** DriverHost 探测时并入 driver.capabilities（UI 据此显隐账号管理/用量等功能）。 */
  capabilities: EngineCapabilitiesSchema.optional(),
});
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

/** 引擎可用模型目录；models 为 null 表示引擎无法提供列表（UI 退回手输）。 */
export const ModelCatalogSchema = z.object({
  engine: EngineIdSchema,
  supported: z.boolean(),
  models: z.array(z.string()).nullable(),
  detail: z.string().optional(),
});
export type ModelCatalog = z.infer<typeof ModelCatalogSchema>;

/** 一次性迁移（v0.5 → v0.6）摘要；由 /health.lastMigration 透出。 */
export const MigrationSummarySchema = z.object({
  migratedAt: z.string(),
  projectCount: z.number().int().nonnegative(),
  sessionCount: z.number().int().nonnegative(),
});
export type MigrationSummary = z.infer<typeof MigrationSummarySchema>;

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
  dataDir: z.string(),
  engines: z.array(ProbeResultSchema),
  /** 仅在本次启动执行过 v0.5→v0.6 迁移时返回；未迁移为 null。 */
  lastMigration: MigrationSummarySchema.nullable().optional(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const SendMessageRequestSchema = z.object({
  text: z.string().min(1).max(1_048_576),
  images: z.array(ImageAttachmentSchema).max(6).optional(),
  /** 这一轮额外引入的技能，与 Bot 上勾选的合并。 */
  skillIds: z.array(z.string().min(1)).max(32).optional(),
  /** 这一轮额外引入的 MCP。dsh 在构造 turn 时丢掉。 */
  mcpServerIds: z.array(z.string().min(1)).max(32).optional(),
});
export type SendMessageRequest = z.infer<typeof SendMessageRequestSchema>;

export const SendMessageResponseSchema = z.object({
  turnId: z.string(),
  threadId: z.string(),
  /** queued（M4-1 R7）：同会话上一轮次生成中，本消息已入队受理而非 409 拒绝。 */
  status: z.enum(["started", "queued"]),
  /** 仅 status=queued 时返回：排队深度（1 = 队首，当前轮次结束后最先启动）。 */
  queuePosition: z.number().int().positive().optional(),
});
export type SendMessageResponse = z.infer<typeof SendMessageResponseSchema>;

export const ApprovalRequestSchema = z.object({
  decision: ApprovalDecisionSchema,
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

/** 项目（原 Channel；移除 botIds/teamIds 阵容字段）。字段名 sharedPrompt/cwd 不变，仅 UI 文案改为「项目指令」。 */
export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sharedPrompt: z.string().optional(),
  cwd: z.string().optional(),
});
export type Project = z.infer<typeof ProjectSchema>;

/** 会话对话对象类型：一会话一对象（OQ-N2）。 */
export const TargetTypeSchema = z.enum(["bot", "team"]);
export type TargetType = z.infer<typeof TargetTypeSchema>;

/** 聊天会话（一级实体，取代 Thread）；id 即 threadId，禁含 `:`。 */
export const SessionMetaSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  targetType: TargetTypeSchema,
  targetId: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string(),
  pinned: z.boolean().default(false),
  /** P1 生效，字段先行。 */
  archived: z.boolean().default(false),
  /** 会话级工作目录覆盖；缺省回落 project.cwd → bot.cwd → process.cwd()。 */
  cwd: z.string().optional(),
  /** 会话级附加指令；追加在 system 提示末尾。 */
  extraPrompt: z.string().optional(),
  /** 任务宿主标记（M5-1 双向绑定）：该会话承载的任务 id（TaskService 维护，1:1 寄生）。 */
  taskHostOf: z.string().optional(),
});
export type SessionMeta = z.infer<typeof SessionMetaSchema>;

/** 本机技能目录记录。path 是含 SKILL.md 的目录，不复制文件。 */
export const SkillRecordSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  path: z.string().min(1),
});
export type SkillRecord = z.infer<typeof SkillRecordSchema>;

export const SkillListSchema = z.object({
  skills: z.array(SkillRecordSchema),
});
export type SkillList = z.infer<typeof SkillListSchema>;

/** Codex `-c mcp_servers.<id>` 的裸键：字母或下划线开头，不含连字符。 */
export const McpServerIdSchema = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]*$/,
    "MCP id 只能包含字母、数字和下划线，且以字母或下划线开头",
  );

export const McpTransportSchema = z.enum(["stdio", "http"]);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpServerSchema = z.object({
  id: McpServerIdSchema,
  name: z.string().min(1),
  transport: McpTransportSchema,
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string()).optional(),
  url: z.string().optional(),
  /** 环境变量名，不存令牌本身。 */
  bearerTokenEnv: z.string().optional(),
});
export type McpServer = z.infer<typeof McpServerSchema>;

export const McpServerListSchema = z.object({
  servers: z.array(McpServerSchema),
});
export type McpServerList = z.infer<typeof McpServerListSchema>;

export const BotMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  engine: EngineIdSchema,
  model: z.string().optional(),
  prompt: z.string().optional(),
  cwd: z.string().optional(),
  avatar: z.string().optional(),
  /** 本机技能库 id。缺省表示不附加。 */
  skillIds: z.array(z.string().min(1)).optional(),
  /** 本机 MCP 服务器 id。dsh 不调用这些服务器。 */
  mcpServerIds: z.array(z.string().min(1)).optional(),
});
export type BotMeta = z.infer<typeof BotMetaSchema>;

export const TeamMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  captainBotId: z.string().min(1),
  memberBotIds: z.array(z.string().min(1)),
});
export type TeamMeta = z.infer<typeof TeamMetaSchema>;

export const SettingsSchema = z.object({
  host: z.string().default("127.0.0.1"),
  port: z.number().int().positive().default(8799),
  dataDir: z.string().optional(),
  maxGlobalActiveTurns: z.number().int().positive().default(8),
  maxQueuedTurnsPerSession: z.number().int().positive().default(8),
  approvalTimeoutMs: z.number().int().positive().default(300_000),
  enginePaths: z
    .object({
      cursor: z.string().nullable().optional(),
      codex: z.string().nullable().optional(),
      codebuddy: z.string().nullable().optional(),
      deepseek: z.string().nullable().optional(),
      devin: z.string().nullable().optional(),
      claude: z.string().nullable().optional(),
      opencode: z.string().nullable().optional(),
      kiro: z.string().nullable().optional(),
      copilot: z.string().nullable().optional(),
      qoder: z.string().nullable().optional(),
      qodercn: z.string().nullable().optional(),
      grok: z.string().nullable().optional(),
      gemini: z.string().nullable().optional(),
    })
    .optional(),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
  serveUi: z.boolean().default(true),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const TranscriptRuntimeLineSchema = z.object({
  kind: z.literal("runtime"),
  sseId: z.string(),
  event: z.unknown(),
});

export const TranscriptMessageLineSchema = z.object({
  kind: z.literal("message"),
  role: z.enum(["user", "assistant", "system"]),
  text: z.string(),
  ts: z.string(),
  /** 用户消息可携带图片附件（base64），回放时用于渲染。 */
  images: z.array(ImageAttachmentSchema).max(6).optional(),
});

// ── M1-A 额度协议 REST 契约（TECH v0.7 §1.4）─────────────────────────

export const UsageWindowSchema = z.object({
  kind: z.enum(["five-hour", "weekly", "monthly", "custom"]),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.number(),
  windowStartsAt: z.number(),
});
export type UsageWindow = z.infer<typeof UsageWindowSchema>;

export const AgentUsageSchema = z.object({
  engine: EngineIdSchema,
  account: z.string().optional(),
  windows: z.array(UsageWindowSchema),
  fetchedAt: z.number(),
});
export type AgentUsage = z.infer<typeof AgentUsageSchema>;

/** GET /engines/usage 响应：支持探测的带读数，不支持的引擎列出（UI 显示「暂不支持」）。 */
export const UsageSnapshotSchema = z.object({
  usages: z.array(AgentUsageSchema),
  unsupported: z.array(EngineIdSchema),
  fetchedAt: z.number(),
});
export type UsageSnapshotDto = z.infer<typeof UsageSnapshotSchema>;

/** GET /engines/usage/stream 的 usage.updated SSE 事件体。 */
export const UsageUpdatedEventSchema = z.object({
  type: z.literal("usage.updated"),
  usages: z.array(AgentUsageSchema),
  unsupported: z.array(EngineIdSchema),
  fetchedAt: z.number(),
});
export type UsageUpdatedEventDto = z.infer<typeof UsageUpdatedEventSchema>;

// ── M2-B 手机设备权限（TECH v0.7 §5）─────────────────────────────────

export const MobilePermSchema = z.enum(["view", "operate"]);
export type MobilePerm = z.infer<typeof MobilePermSchema>;

/** ~/.botmaestro/mobile/devices.json 的一条设备记录（不含任何凭据）。 */
export const MobileDeviceSchema = z.object({
  deviceId: z.string().min(1),
  label: z.string(),
  perm: MobilePermSchema,
  /** ISO 时间 */
  pairedAt: z.string(),
});
export type MobileDevice = z.infer<typeof MobileDeviceSchema>;

// ── M3-B 发送可靠性（TECH §6.1 三段式：out → daemon stdin → receipt） ──

export const OutboxStatusSchema = z.enum([
  /** 已落盘待送达 */
  "out",
  /** daemon 已写 stdin，收到回执 */
  "receipt",
  /** 明确 session-not-found；允许同 ref 重试 */
  "undelivered",
  /** 其它失败（断连/超时等）；保留待人工处理，不自动重发 */
  "pending",
]);
export type OutboxStatus = z.infer<typeof OutboxStatusSchema>;

export const OutboxEntrySchema = z.object({
  ref: z.string().min(1),
  sessionId: z.string().min(1),
  text: z.string(),
  status: OutboxStatusSchema,
  /** ISO 时间（最近一次状态变更） */
  ts: z.string(),
  error: z.string().optional(),
});
export type OutboxEntry = z.infer<typeof OutboxEntrySchema>;

// ── M3-C 定时任务（TECH §8：非目标 cron/Webhook/失败重试队列） ─────────

export const ScheduleTriggerSchema = z.union([
  /** 每 N 分钟 */
  z.object({ everyMinutes: z.number().int().min(1).max(60 * 24 * 7) }),
  /** 每日 HH:MM（本机时区） */
  z.object({ at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
]);
export type ScheduleTrigger = z.infer<typeof ScheduleTriggerSchema>;

export const ScheduleRecordSchema = z.object({
  id: z.string().min(1),
  /** 定时目标（TECH §3：Task/会话启动配置同源；engine-resume v0.7 只定义不执行） */
  target: z.union([
    z.object({ kind: z.literal("task-start"), taskId: z.string().min(1) }),
    z.object({ kind: z.literal("session-send"), sessionId: z.string().min(1), message: z.string().min(1) }),
    z.object({ kind: z.literal("engine-resume"), engine: EngineIdSchema, account: z.string().optional() }),
  ]),
  trigger: ScheduleTriggerSchema,
  enabled: z.boolean().default(true),
  /** ISO；上次触发（成功才更新） */
  lastRunAt: z.string().optional(),
  nextRunAt: z.number().optional(),
});
export type ScheduleRecord = z.infer<typeof ScheduleRecordSchema>;
