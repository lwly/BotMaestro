import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { ApprovalRequiredEventSchema } from "@botmaestro/protocol";

/**
 * 审批 pending 落盘（M4-1 R5）：`dataDir/pending-approvals.jsonl` 追加写。
 * 风格对齐 outbox-store：pending 行与 resolved 行均为追加（append-only），
 * 读取时按 approvalId 折叠取最后一行——resolved 行覆盖 pending 行，
 * 避免并发场景下改写整文件。
 */
export const PendingApprovalRecordSchema = z.object({
  approvalId: z.string().min(1),
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  /** 完整 approval.required 事件，恢复时据此重建 pending 槽位。 */
  required: ApprovalRequiredEventSchema,
  /** 超时截止时间（ISO）；重启后按剩余时间重设超时 timer。 */
  deadlineAt: z.string(),
  recordedAt: z.string(),
});
export type PendingApprovalRecord = z.infer<typeof PendingApprovalRecordSchema>;

const PendingResolvedLineSchema = z.object({
  approvalId: z.string().min(1),
  resolvedAt: z.string(),
});

const PendingApprovalLineSchema = z.discriminatedUnion("kind", [
  PendingApprovalRecordSchema.extend({ kind: z.literal("pending") }),
  PendingResolvedLineSchema.extend({ kind: z.literal("resolved") }),
]);
type PendingApprovalLine = z.infer<typeof PendingApprovalLineSchema>;

export class PendingApprovalsStore {
  constructor(private readonly dataDir: string) {}

  private filePath(): string {
    return join(this.dataDir, "pending-approvals.jsonl");
  }

  async appendPending(record: PendingApprovalRecord): Promise<void> {
    await this.appendLine({ kind: "pending", ...record });
  }

  /** 裁决/超时后追加 resolved 行（折叠语义上删除 pending 行）。 */
  async appendResolved(approvalId: string): Promise<void> {
    await this.appendLine({
      kind: "resolved",
      approvalId,
      resolvedAt: new Date().toISOString(),
    });
  }

  /** 折叠后的未决审批清单（同 approvalId 取最后一行；resolved 终结）。 */
  async listPending(): Promise<PendingApprovalRecord[]> {
    let raw: string;
    try {
      raw = await readFile(this.filePath(), "utf8");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return [];
      return [];
    }
    const latest = new Map<string, PendingApprovalLine>();
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = PendingApprovalLineSchema.safeParse(JSON.parse(line));
        if (parsed.success) latest.set(parsed.data.approvalId, parsed.data);
      } catch {
        /* 单行损坏不影响其它记录 */
      }
    }
    const out: PendingApprovalRecord[] = [];
    for (const entry of latest.values()) {
      if (entry.kind === "pending") {
        const { kind: _kind, ...record } = entry;
        out.push(record);
      }
    }
    return out;
  }

  private async appendLine(line: PendingApprovalLine): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await appendFile(this.filePath(), `${JSON.stringify(line)}\n`, "utf8");
  }
}
