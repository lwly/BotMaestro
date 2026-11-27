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

export class SessionService {
  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
    private readonly transcripts: TranscriptStore,
  ) {}

  /** 新建会话：projectId 由路径参数提供；name 缺省取对象名；sessionId 服务端生成（sess-*，无冒号）。 */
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
    return this.registry.patchSession(this.dataDir, sessionId, patch);
  }

  /** 删除会话并清空 transcript（不删除 Bot/小队本身）。 */
  async delete(sessionId: string): Promise<void> {
    await this.registry.deleteSession(this.dataDir, sessionId);
    await this.transcripts.clear(sessionId);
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
