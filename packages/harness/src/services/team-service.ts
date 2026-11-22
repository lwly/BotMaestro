import { TeamCreateSchema, TeamPatchSchema } from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";

export class TeamService {
  constructor(
    private readonly registry: Registry,
    private readonly dataDir: string,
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

  async delete(teamId: string) {
    await this.registry.deleteTeam(this.dataDir, teamId);
  }
}