import {
  UserSettingsPatchSchema,
  UserSettingsSchema,
  type UserSettings,
} from "@botmaestro/protocol";
import type { HarnessConfig } from "../config.js";
import { dataPath, readJsonFile, writeJsonAtomic } from "../persistence/json-store.js";
import type { ApprovalRulesStore } from "../persistence/approval-rules-store.js";

export class SettingsService {
  constructor(
    private readonly config: HarnessConfig,
    private readonly approvalRules: ApprovalRulesStore,
  ) {}

  async getEffective(): Promise<UserSettings & { dataDir: string; host: string; port: number }> {
    const stored = UserSettingsSchema.parse(
      await readJsonFile(dataPath(this.config.dataDir, "settings.json"), {}),
    );
    return {
      ...stored,
      theme: stored.theme ?? "dark",
      dataDir: this.config.dataDir,
      host: this.config.host,
      port: this.config.port,
      maxGlobalActiveTurns:
        stored.maxGlobalActiveTurns ?? this.config.maxGlobalActiveTurns,
      approvalTimeoutMs:
        stored.approvalTimeoutMs ?? this.config.approvalTimeoutMs,
      logLevel: stored.logLevel ?? this.config.logLevel,
    };
  }

  async patch(body: unknown): Promise<UserSettings> {
    const patch = UserSettingsPatchSchema.parse(body);
    const current = UserSettingsSchema.parse(
      await readJsonFile(dataPath(this.config.dataDir, "settings.json"), {}),
    );
    const next = UserSettingsSchema.parse({ ...current, ...patch });
    await writeJsonAtomic(dataPath(this.config.dataDir, "settings.json"), next);
    return next;
  }

  getApprovalRules() {
    return this.approvalRules.getRules();
  }
}