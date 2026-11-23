import {
  UserSettingsPatchSchema,
  UserSettingsSchema,
  type EngineApiKeys,
  type EngineSecretsStatus,
  type UserSettings,
} from "@botmaestro/protocol";
import type { HarnessConfig } from "../config.js";
import { dataPath, readJsonFile, writeJsonAtomic } from "../persistence/json-store.js";
import type { ApprovalRulesStore } from "../persistence/approval-rules-store.js";

const CURSOR_ENV = "CURSOR_API_KEY";

export type EffectiveSettings = UserSettings & {
  dataDir: string;
  host: string;
  port: number;
  engineSecrets: EngineSecretsStatus;
};

/**
 * User settings persistence + in-memory engine API keys (F-SET-05).
 * Keys never land in settings.json; they only mutate process.env for Drivers.
 */
export class SettingsService {
  /** Session-only secrets (Web / runtime PATCH); desktop also injects via env at spawn. */
  private readonly memoryKeys: { cursor?: string } = {};

  constructor(
    private readonly config: HarnessConfig,
    private readonly approvalRules: ApprovalRulesStore,
  ) {
    const fromEnv = process.env[CURSOR_ENV]?.trim();
    if (fromEnv) this.memoryKeys.cursor = fromEnv;
  }

  async getEffective(): Promise<EffectiveSettings> {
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
      engineSecrets: this.secretsStatus(),
    };
  }

  async patch(body: unknown): Promise<EffectiveSettings> {
    const patch = UserSettingsPatchSchema.parse(body);
    const { engineApiKeys, ...persistPatch } = patch;

    if (engineApiKeys !== undefined) {
      this.applyEngineApiKeys(engineApiKeys);
    }

    const current = UserSettingsSchema.parse(
      await readJsonFile(dataPath(this.config.dataDir, "settings.json"), {}),
    );
    const next = UserSettingsSchema.parse({ ...current, ...persistPatch });
    await writeJsonAtomic(dataPath(this.config.dataDir, "settings.json"), next);

    return {
      ...next,
      theme: next.theme ?? "dark",
      dataDir: this.config.dataDir,
      host: this.config.host,
      port: this.config.port,
      maxGlobalActiveTurns:
        next.maxGlobalActiveTurns ?? this.config.maxGlobalActiveTurns,
      approvalTimeoutMs:
        next.approvalTimeoutMs ?? this.config.approvalTimeoutMs,
      logLevel: next.logLevel ?? this.config.logLevel,
      engineSecrets: this.secretsStatus(),
    };
  }

  getApprovalRules() {
    return this.approvalRules.getRules();
  }

  secretsStatus(): EngineSecretsStatus {
    return {
      cursor: Boolean(this.memoryKeys.cursor || process.env[CURSOR_ENV]),
    };
  }

  private applyEngineApiKeys(keys: EngineApiKeys): void {
    if (keys.cursor === undefined) return;
    if (keys.cursor === null || keys.cursor.trim() === "") {
      delete this.memoryKeys.cursor;
      delete process.env[CURSOR_ENV];
      return;
    }
    const value = keys.cursor.trim();
    this.memoryKeys.cursor = value;
    process.env[CURSOR_ENV] = value;
  }
}
