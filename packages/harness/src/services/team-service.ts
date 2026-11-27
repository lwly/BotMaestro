import { TeamCreateSchema, TeamPatchSchema } from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";

export class TeamService {
  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
    private readonly transcripts: TranscriptStore,
  ) {}

  list() {
    return this.registry.listTeams();
  }

  get(teamId: string) {
    return this.registry.requireTeam(teamId);
  }

  async create(body: unknown) {
    const team = TeamCreateSchema.parse(body);
    return this.registry.createTeam(this.dataDir, team);
  }

  async patch(teamId: string, body: unknown) {
    const patch = TeamPatchSchema.parse(body);
    return this.registry.patchTeam(this.dataDir, teamId, patch);
  }

  /** 删除小队：级联删除其全部会话并清理 transcript。 */
  async delete(teamId: string) {
    const { removedSessionIds } = await this.registry.deleteTeam(this.dataDir, teamId);
    for (const sessionId of removedSessionIds) {
      await this.transcripts.clear(sessionId);
    }
  }

  /** 删除前影响统计（OQ-N9）：引用该小队的会话数。 */
  impact(teamId: string) {
    this.registry.requireTeam(teamId);
    return {
      targetType: "team" as const,
      targetId: teamId,
      sessionCount: this.registry.sessionsReferencingTarget("team", teamId).length,
    };
  }
}
