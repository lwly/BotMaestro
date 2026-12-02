// 用量 DTO 的唯一来源是 ../api.js 的 zod schema（协议先行）；
// 这里只做别名导出，供 quota/pace.ts 与 UI 引用，避免同名类型双声明。
export type { UsageWindow, AgentUsage, UsageSnapshotDto as UsageSnapshot } from "../api.js";
export type { UsageUpdatedEventDto as UsageUpdatedEvent } from "../api.js";

/**
 * ok: 有余量 · tight: 接近上限 · exhausted: 已触顶，再跑就会停
 * unknown: 无读数或读数过时，无从判断
 */
export type QuotaState = "ok" | "tight" | "unknown" | "exhausted";
