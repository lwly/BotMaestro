import { z } from "zod";

/**
 * daemon 协议（TECH v0.7 §6，M3-A）：harness(core) ↔ daemon，NDJSON over
 * Unix socket（macOS）/named pipe。daemon 持有全部 CLI 进程与输出环形缓冲。
 * 独立于 relay 信封演进：DAEMON_PROTOCOL_VERSION 独立、初版 1。
 * 方法最小集：spawn / list / kill / replay；attach 以 stream 帧自动推送（spawn 即挂上）。
 * 补充 stdin（dsh 等以 stdin 读任务文本的引擎必需）：{ procId, data?, end? }。
 * 每进程带 owner（sessionId）供重连对账；永不经 shell。
 */

export const DAEMON_PROTOCOL_VERSION = 1;

export const DaemonProcSpecSchema = z.object({
  /** 全局唯一，即 ProcSpec.id，同时作为 procId */
  id: z.string().min(1),
  argv: z.array(z.string().min(1)),
  cwd: z.string().min(1),
  env: z.record(z.string()).optional(),
  stdin: z.enum(["ignore", "pipe"]).optional(),
  purpose: z.enum(["turn", "probe", "usage", "login"]),
  /** 归属会话（重连对账依据：owner 无会话认领且不在启动途中 → kill 防孤儿） */
  owner: z.string().min(1),
});
export type DaemonProcSpec = z.infer<typeof DaemonProcSpecSchema>;

export const DaemonSpawnResultSchema = z.object({
  procId: z.string(),
  pid: z.number(),
});
export type DaemonSpawnResult = z.infer<typeof DaemonSpawnResultSchema>;

export const DaemonProcInfoSchema = z.object({
  id: z.string(),
  pid: z.number(),
  purpose: z.string(),
  owner: z.string(),
  alive: z.boolean(),
});
export type DaemonProcInfo = z.infer<typeof DaemonProcInfoSchema>;

export const DaemonReplayResultSchema = z.object({
  procId: z.string(),
  /** base64（fd 与原始字节顺序保留：stdout/stderr 交错按到达序） */
  chunks: z.array(
    z.object({
      fd: z.enum(["stdout", "stderr"]),
      /** base64 编码 */
      data: z.string(),
      /** 原 seq；客户端按 lastSeq 去重后按序回放 */
      seq: z.number(),
    }),
  ),
  /** 已缓冲的最新 seq；后续 stream 帧从该序号之后开始（回放+续流去重） */
  lastSeq: z.number(),
});
export type DaemonReplayResult = z.infer<typeof DaemonReplayResultSchema>;

// ── 帧（discriminated union on kind） ────────────────────────────────

export const DaemonRequestFrameSchema = z.object({
  v: z.literal(DAEMON_PROTOCOL_VERSION),
  kind: z.literal("req"),
  id: z.string().min(1),
  method: z.enum(["spawn", "list", "kill", "replay", "stdin"]),
  params: z.unknown(),
});
export type DaemonRequestFrame = z.infer<typeof DaemonRequestFrameSchema>;

export const DaemonResponseFrameSchema = z.object({
  v: z.literal(DAEMON_PROTOCOL_VERSION),
  kind: z.literal("res"),
  id: z.string(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
});
export type DaemonResponseFrame = z.infer<typeof DaemonResponseFrameSchema>;

/** stdout/stderr 输出块；seq 每进程单调递增，重连后按 lastSeq 去重。 */
export const DaemonStreamFrameSchema = z.object({
  v: z.literal(DAEMON_PROTOCOL_VERSION),
  kind: z.literal("stream"),
  procId: z.string(),
  seq: z.number(),
  fd: z.enum(["stdout", "stderr"]),
  data: z.string(),
});
export type DaemonStreamFrame = z.infer<typeof DaemonStreamFrameSchema>;

export const DaemonExitFrameSchema = z.object({
  v: z.literal(DAEMON_PROTOCOL_VERSION),
  kind: z.literal("exit"),
  procId: z.string(),
  code: z.number().nullable(),
  signal: z.string().nullable(),
});
export type DaemonExitFrame = z.infer<typeof DaemonExitFrameSchema>;

export const DaemonFrameSchema = z.discriminatedUnion("kind", [
  DaemonRequestFrameSchema,
  DaemonResponseFrameSchema,
  DaemonStreamFrameSchema,
  DaemonExitFrameSchema,
]);
export type DaemonFrame = z.infer<typeof DaemonFrameSchema>;

export function parseDaemonFrame(raw: string): DaemonFrame | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = DaemonFrameSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}
