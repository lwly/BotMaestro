import {
  UserSettingsPatchSchema,
  UserSettingsSchema,
  type EngineAccountMeta,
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
      maxQueuedTurnsPerSession:
        stored.maxQueuedTurnsPerSession ?? this.config.maxQueuedTurnsPerSession,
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
      maxQueuedTurnsPerSession:
        next.maxQueuedTurnsPerSession ?? this.config.maxQueuedTurnsPerSession,
      approvalTimeoutMs:
        next.approvalTimeoutMs ?? this.config.approvalTimeoutMs,
      logLevel: next.logLevel ?? this.config.logLevel,
      engineSecrets: this.secretsStatus(),
    };
  }

  getApprovalRules() {
    return this.approvalRules.getRules();
  }

  /**
   * 云端中转 WSS 地址（远程指挥）：settings.json 覆盖优先，
   * 否则回落 env/默认（config.relayUrl）。
   */
  async getRelayUrl(): Promise<string> {
    const stored = UserSettingsSchema.parse(
      await readJsonFile(dataPath(this.config.dataDir, "settings.json"), {}),
    );
    return stored.relayUrl ?? this.config.relayUrl;
  }

  /** 保存云端地址覆盖；传 null 清除覆盖（回落 env/默认）。 */
  async setRelayUrl(url: string | null): Promise<string> {
    const current = UserSettingsSchema.parse(
      await readJsonFile(dataPath(this.config.dataDir, "settings.json"), {}),
    );
    const next = UserSettingsSchema.parse({ ...current });
    if (url == null || url.trim() === "") {
      delete next.relayUrl;
    } else {
      next.relayUrl = url.trim();
    }
    await writeJsonAtomic(dataPath(this.config.dataDir, "settings.json"), next);
    return next.relayUrl ?? this.config.relayUrl;
  }

  /** 引擎多账号元数据（M2-A）：settings.json 只记 id/engine/label/isDefault，不存凭据。 */
  async getAccounts(): Promise<EngineAccountMeta[]> {
    const stored = UserSettingsSchema.parse(
      await readJsonFile(dataPath(this.config.dataDir, "settings.json"), {}),
    );
    return stored.accounts ?? [];
  }

  async saveAccounts(accounts: EngineAccountMeta[]): Promise<void> {
    const current = UserSettingsSchema.parse(
      await readJsonFile(dataPath(this.config.dataDir, "settings.json"), {}),
    );
    const next = UserSettingsSchema.parse({ ...current, accounts });
    await writeJsonAtomic(dataPath(this.config.dataDir, "settings.json"), next);
  }

  secretsStatus(): EngineSecretsStatus {
    return {
      cursor: Boolean(this.memoryKeys.cursor || process.env[CURSOR_ENV]),
    };
  }

  private applyEngineApiKeys(keys: EngineApiKeys): void {
    if (keys.cursor !== undefined) {
      applyKey(keys.cursor, CURSOR_ENV, this.memoryKeys, "cursor");
    }
  }
}

function applyKey(
  value: string | null | undefined,
  envName: string,
  memoryKeys: Record<string, string | undefined>,
  slot: string,
): void {
  if (value == null || value.trim() === "") {
    delete memoryKeys[slot];
    delete process.env[envName];
    return;
  }
  const trimmed = value.trim();
  memoryKeys[slot] = trimmed;
  process.env[envName] = trimmed;
}
