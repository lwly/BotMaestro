import {
  SessionCreateSchema,
  SessionPatchSchema,
  TargetImpactSchema,
  assertValidSessionId,
  newSessionId,
  type SessionMeta,
  type SessionSummary,
  type TargetImpact,
  type TargetType,
} from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import { threadPreview } from "../persistence/thread-preview.js";
import { AppError } from "../http/middleware/error-handler.js";

/**
 * 任务宿主身份校验回调（M5-1 会话解耦）：SessionService 不依赖 TaskService
 * （避免服务环依赖），由 AppContext 注入 TaskService.guardTaskHost。
 * action：delete = 删除会话；retarget = 更换对话对象。
 */
export type TaskHostGuard = (sessionId: string, action: "delete" | "retarget") => void;

export class SessionService {
  private taskHostGuard: TaskHostGuard | null = null;

  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
    private readonly transcripts: TranscriptStore,
  ) {}

  /** M5-1：注入任务宿主身份校验（未注入时不拦截）。 */
  setTaskHostGuard(guard: TaskHostGuard | null): void {
    this.taskHostGuard = guard;
  }

  /**
   * 新建会话：projectId 由路径参数提供；name 缺省取对象名；sessionId 服务端
   * 生成（sess-*，无冒号）。taskHostOf 由 TaskService 寄生创建时透传（M5-1）。
   */
  async create(projectId: string, body: unknown): Promise<SessionMeta> {
    const input = SessionCreateSchema.parse(body);
    const target = this.registry.requireTarget(input.targetType, input.targetId);
    const meta: SessionMeta = {
      id: newSessionId(),
      projectId,
      targetType: input.targetType,
      targetId: input.targetId,
      name: input.name?.trim() || target.name,
      createdAt: new Date().toISOString(),
      pinned: false,
      archived: false,
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(input.extraPrompt ? { extraPrompt: input.extraPrompt } : {}),
      // M5-1：任务宿主标记（双向绑定）
      ...(input.taskHostOf ? { taskHostOf: input.taskHostOf } : {}),
    };
    try {
      assertValidSessionId(meta.id);
    } catch {
      throw new AppError(
        "VALIDATION",
        `非法 sessionId ${meta.id}（禁止包含 ":"）`,
        400,
      );
    }
    return this.registry.createSession(this.dataDir, meta);
  }

  /** 会话详情（含内联 target）。 */
  async get(sessionId: string): Promise<SessionSummary> {
    const session = this.registry.requireSession(sessionId);
    const target = this.registry.requireTarget(session.targetType, session.targetId);
    const preview = await threadPreview(this.transcripts, session.id);
    return {
      session,
      target,
      preview,
      unread: 0,
      approvalPending: false,
    };
  }

  async patch(sessionId: string, body: unknown): Promise<SessionMeta> {
    const patch = SessionPatchSchema.parse(body);
    // M5-1：宿主会话更换对话对象需过任务身份校验
    if (patch.targetId !== undefined && patch.targetId !== null) {
      const current = this.registry.requireSession(sessionId);
      if (patch.targetId !== current.targetId) {
        this.taskHostGuard?.(sessionId, "retarget");
      }
    }
    return this.registry.patchSession(this.dataDir, sessionId, patch);
  }

  /** 删除会话并清空 transcript（不删除 Bot/小队本身）。 */
  async delete(sessionId: string): Promise<void> {
    // M5-1：宿主会话删除校验——承载未终结任务时拒绝（409 REFERENCED）
    this.taskHostGuard?.(sessionId, "delete");
    await this.registry.deleteSession(this.dataDir, sessionId);
    await this.transcripts.clear(sessionId);
  }

  /**
   * M5-1 旧数据回填：按 tasks 反查补写 taskHostOf 标记（幂等，有变更才落盘）。
   * 迁移入口之一；TaskService.load 亦会调用兜底。
   */
  async backfillTaskHosts(mapping: Array<{ sessionId: string; taskId: string }>): Promise<number> {
    let changed = 0;
    for (const { sessionId, taskId } of mapping) {
      const session = this.registry.getSession(sessionId);
      if (session && !session.taskHostOf) {
        session.taskHostOf = taskId;
        changed += 1;
      }
    }
    if (changed > 0) await this.registry.persistSessions(this.dataDir);
    return changed;
  }

  /** 删除 Bot/小队前的二次确认数据（OQ-N9）。 */
  impact(targetType: TargetType, targetId: string): TargetImpact {
    // 校验对象存在（Bot 404 / 小队 404 / Bot 被小队引用不影响 impact 查询）
    this.registry.requireTarget(targetType, targetId);
    return TargetImpactSchema.parse({
      targetType,
      targetId,
      sessionCount: this.registry.sessionsReferencingTarget(targetType, targetId)
        .length,
    });
  }
}
