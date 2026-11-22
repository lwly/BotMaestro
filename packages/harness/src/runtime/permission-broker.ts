import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ApprovalDecision, ApprovalRequiredEvent } from "@botmaestro/protocol";
import type { EngineDriver } from "@botmaestro/driver-core";
import type { EventHub } from "../events/event-hub.js";
import { AppError } from "../http/middleware/error-handler.js";

interface PendingRecord {
  approvalId: string;
  threadId: string;
  turnId: string;
  driver: EngineDriver;
  timer: ReturnType<typeof setTimeout>;
}

export class PermissionBroker {
  private readonly pending = new Map<string, PendingRecord>();

  constructor(
    private readonly hub: EventHub,
    private readonly dataDir: string,
    private readonly approvalTimeoutMs: number,
  ) {}

  track(
    ev: ApprovalRequiredEvent,
    driver: EngineDriver,
  ): void {
    if (this.pending.has(ev.approvalId)) return;

    const timer = setTimeout(() => {
      void this.resolve(ev.approvalId, "deny", true);
    }, this.approvalTimeoutMs);

    this.pending.set(ev.approvalId, {
      approvalId: ev.approvalId,
      threadId: ev.threadId,
      turnId: ev.turnId,
      driver,
      timer,
    });

    void this.audit(ev);
  }

  async resolve(
    approvalId: string,
    decision: ApprovalDecision,
    fromTimeout = false,
  ): Promise<void> {
    const rec = this.pending.get(approvalId);
    if (!rec) {
      throw new AppError("NOT_FOUND", "审批不存在或已处理", 404);
    }
    clearTimeout(rec.timer);
    this.pending.delete(approvalId);

    await rec.driver.respondApproval(approvalId, decision);
    await this.hub.publish(rec.threadId, {
      v: 1,
      type: "approval.resolved",
      threadId: rec.threadId,
      turnId: rec.turnId,
      approvalId,
      decision,
    });

    if (fromTimeout) {
      await this.hub.publish(rec.threadId, {
        v: 1,
        type: "turn.failed",
        threadId: rec.threadId,
        turnId: rec.turnId,
        code: "APPROVAL_TIMEOUT",
        messageZh: "审批超时，已自动拒绝",
      });
    }
  }

  private async audit(ev: ApprovalRequiredEvent): Promise<void> {
    const id = randomUUID();
    const path = join(this.dataDir, "approvals", `${ev.approvalId}-${id}.json`);
    await writeFile(
      path,
      JSON.stringify(
        { recordedAt: new Date().toISOString(), required: ev },
        null,
        2,
      ),
      "utf8",
    );
  }
}