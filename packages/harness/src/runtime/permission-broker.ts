import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ApprovalDecision, ApprovalRequiredEvent } from "@botmaestro/protocol";
import type { EngineDriver } from "@botmaestro/driver-core";
import { approvalPathCandidate } from "../domain/approval-path.js";
import type { EventHub } from "../events/event-hub.js";
import { AppError } from "../http/middleware/error-handler.js";
import type { ApprovalRulesStore } from "../persistence/approval-rules-store.js";
import type { PendingApprovalsStore } from "../persistence/pending-approvals-store.js";

interface PendingRecord {
  approvalId: string;
  threadId: string;
  turnId: string;
  driver: EngineDriver;
  required: ApprovalRequiredEvent;
  timer: ReturnType<typeof setTimeout>;
}

/** threadId → driver 解析器（重启恢复用；会话已删/引擎不可用返回 undefined）。 */
export type DriverForThreadResolver = (threadId: string) => EngineDriver | undefined;

export class PermissionBroker {
  private readonly pending = new Map<string, PendingRecord>();

  constructor(
    private readonly hub: EventHub,
    private readonly dataDir: string,
    private readonly rules: ApprovalRulesStore,
    private readonly approvalTimeoutMs: number,
    /** M4-1 R5：审批 pending 落盘（track 追加 / resolve 追加 resolved 行）。 */
    private readonly store: PendingApprovalsStore,
  ) {}

  track(ev: ApprovalRequiredEvent, driver: EngineDriver): void {
    if (this.pending.has(ev.approvalId)) return;

    const candidate = approvalPathCandidate(ev);
    if (candidate && this.rules.matchesPath(candidate)) {
      void this.finish(ev, driver, "allow_once", false);
      return;
    }

    const deadlineAt = Date.now() + this.approvalTimeoutMs;
    const timer = setTimeout(() => {
      void this.resolve(ev.approvalId, "deny", true);
    }, this.approvalTimeoutMs);

    this.pending.set(ev.approvalId, {
      approvalId: ev.approvalId,
      threadId: ev.threadId,
      turnId: ev.turnId,
      driver,
      required: ev,
      timer,
    });

    // M4-1 R5：pending 落盘（追加式），重启后 load() 读回恢复
    void this.store
      .appendPending({
        approvalId: ev.approvalId,
        threadId: ev.threadId,
        turnId: ev.turnId,
        required: ev,
        deadlineAt: new Date(deadlineAt).toISOString(),
        recordedAt: new Date().toISOString(),
      })
      .catch((err) => console.error("审批 pending 落盘失败", err));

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

    // M4-1 R5：折叠删除落盘 pending 行
    void this.store.appendResolved(approvalId).catch((err) =>
      console.error("审批 resolved 落盘失败", err),
    );

    let driverDecision: ApprovalDecision = decision;
    if (decision === "allow_dir") {
      const path = approvalPathCandidate(rec.required);
      if (path) await this.rules.addPrefix(path);
      driverDecision = "allow_once";
    }

    await this.finish(rec.required, rec.driver, driverDecision, fromTimeout, decision);
  }

  /**
   * 重启恢复（M4-1 R5）：读回落盘 pending，重建内存 Map，并按剩余时间重设
   * 超时 timer（已过期立即走超时拒绝路径）。引擎不可用/会话已删的记录清除
   * 落盘行（无法裁决，保留只会永久悬挂）。返回恢复条数。
   */
  async load(getDriver: DriverForThreadResolver): Promise<number> {
    const records = await this.store.listPending();
    let recovered = 0;
    for (const rec of records) {
      if (this.pending.has(rec.approvalId)) continue;
      const driver = getDriver(rec.threadId);
      if (!driver) {
        void this.store.appendResolved(rec.approvalId).catch(() => {});
        continue;
      }
      const remaining = new Date(rec.deadlineAt).getTime() - Date.now();
      const timer = setTimeout(() => {
        void this.resolve(rec.approvalId, "deny", true);
      }, Math.max(0, remaining));

      this.pending.set(rec.approvalId, {
        approvalId: rec.approvalId,
        threadId: rec.threadId,
        turnId: rec.turnId,
        driver,
        required: rec.required,
        timer,
      });

      await this.hub
        .publish(rec.threadId, {
          v: 1,
          type: "approval.recovered",
          threadId: rec.threadId,
          turnId: rec.turnId,
          approvalId: rec.approvalId,
        })
        .catch(() => {});
      recovered += 1;
    }
    return recovered;
  }

  /** 优雅关闭：清掉全部超时 timer（落盘行保留给下次启动恢复）。 */
  dispose(): void {
    for (const rec of this.pending.values()) {
      clearTimeout(rec.timer);
    }
    this.pending.clear();
  }

  private async finish(
    ev: ApprovalRequiredEvent,
    driver: EngineDriver,
    driverDecision: ApprovalDecision,
    fromTimeout: boolean,
    uiDecision?: ApprovalDecision,
  ): Promise<void> {
    await driver.respondApproval(ev.approvalId, driverDecision);
    await this.hub.publish(ev.threadId, {
      v: 1,
      type: "approval.resolved",
      threadId: ev.threadId,
      turnId: ev.turnId,
      approvalId: ev.approvalId,
      decision: uiDecision ?? driverDecision,
    });

    if (fromTimeout) {
      await this.hub.publish(ev.threadId, {
        v: 1,
        type: "turn.failed",
        threadId: ev.threadId,
        turnId: ev.turnId,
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
