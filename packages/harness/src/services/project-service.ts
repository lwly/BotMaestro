import {
  ProjectCreateSchema,
  ProjectPatchSchema,
  type ProjectSessionList,
  type SessionSummary,
} from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import { threadPreview } from "../persistence/thread-preview.js";

export class ProjectService {
  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
    private readonly transcripts: TranscriptStore,
  ) {}

  list() {
    return this.registry.listProjects();
  }

  get(projectId: string) {
    return this.registry.requireProject(projectId);
  }

  async create(body: unknown) {
    const project = ProjectCreateSchema.parse(body);
    return this.registry.createProject(this.dataDir, project);
  }

  async patch(projectId: string, body: unknown) {
    const patch = ProjectPatchSchema.parse(body);
    return this.registry.patchProject(this.dataDir, projectId, patch);
  }

  /** 删除项目并级联删除其下全部会话（含 transcript 文件）。 */
  async delete(projectId: string) {
    const { removedSessionIds } = await this.registry.deleteProject(
      this.dataDir,
      projectId,
    );
    for (const sessionId of removedSessionIds) {
      await this.transcripts.clear(sessionId);
    }
  }

  /** 项目会话列表（取代旧 roster）：session + 内联 target + preview；unread 恒 0（与 v0.5 一致）。 */
  async sessions(projectId: string): Promise<ProjectSessionList> {
    this.registry.requireProject(projectId);
    const summaries: SessionSummary[] = [];
    for (const session of this.registry.listSessionsByProject(projectId)) {
      const target =
        session.targetType === "bot"
          ? this.registry.getBot(session.targetId)
          : this.registry.getTeam(session.targetId);
      if (!target) continue; // 对象已被删除的孤儿会话不展示（正常应由级联删除清掉）
      const preview = await threadPreview(this.transcripts, session.id);
      summaries.push({
        session,
        target,
        preview,
        unread: 0,
        approvalPending: false,
      });
    }
    return { projectId, sessions: summaries };
  }
}
