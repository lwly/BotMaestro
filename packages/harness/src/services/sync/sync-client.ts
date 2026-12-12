/**
 * Harness Sync Client (M5-Sync / G10).
 * Background push/pull of workspace metadata; never blocks chat.
 * v0.6：实体 kind project/session/bot/team；旧 channel / thread_index kind 在
 * pull 侧忽略（开发期云端数据，重置即可）。
 */
import { createHash } from "node:crypto";
import {
  DeleteCloudDataRequestSchema,
  SyncPolicyPatchSchema,
  SyncPolicySchema,
  SyncRunRequestSchema,
  SyncStatusSchema,
  type BotMeta,
  type Project,
  type SessionMeta,
  type SyncPhase,
  type SyncPolicy,
  type SyncRunRequest,
  type SyncRunResponse,
  type SyncStatus,
  type TeamMeta,
} from "@botmaestro/protocol";
import type { AccountService } from "../account-service.js";
import type { Registry } from "../../domain/registry.js";
import { AppError } from "../../http/middleware/error-handler.js";
import {
  dataPath,
  writeJsonAtomic,
} from "../../persistence/json-store.js";
import type { TranscriptStore } from "../../persistence/transcript-store.js";
import { MockSyncBackend } from "./mock-backend.js";
import { RemoteSyncBackend } from "./remote-backend.js";
import { normalizeRemoteBaseUrl } from "../remote-url.js";
import {
  assertNoForbiddenSyncPayload,
  sanitizeBot,
  sanitizeProject,
  sanitizeSession,
  sanitizeTeam,
} from "./sanitize.js";
import {
  decryptTranscriptLines,
  encryptTranscriptLines,
  isEncryptedTranscriptPayload,
  loadOrCreateClientEncryptKey,
} from "./transcript-crypto.js";
import {
  entityKey,
  type LocalRevision,
  type SyncEntity,
  type SyncEntityKind,
  type SyncLocalState,
  type SyncBackend,
} from "./types.js";

export type SyncMode = "mock" | "remote";

export interface SyncClientOptions {
  dataDir: string;
  mode: SyncMode;
  /** Shared mock cloud root (two devices = two dataDirs, one mockDir). */
  mockDir: string;
  /** remote 账号/同步服务根地址。 */
  baseUrl?: string;
}

const STATE_FILE = ["sync", "state.json"] as const;

/** pull 侧可识别的实体 kind；其余（含旧 channel / thread_index）忽略。 */
const SUPPORTED_PULL_KINDS = new Set<SyncEntityKind>([
  "bot",
  "team",
  "project",
  "session",
  "transcript",
]);

export class SyncClient {
  private state: SyncLocalState;
  private phase: SyncPhase = "logged_out";
  private running = false;
  private readonly backend: SyncBackend;
  private readonly mode: SyncMode;
  private readonly baseUrl?: string;

  private constructor(
    private readonly opts: SyncClientOptions,
    private readonly account: AccountService,
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    state: SyncLocalState,
  ) {
    this.state = state;
    this.mode = opts.mode;
    this.baseUrl = opts.baseUrl;
    this.backend =
      opts.mode === "remote"
        ? new RemoteSyncBackend(normalizeRemoteBaseUrl(opts.baseUrl))
        : new MockSyncBackend(opts.mockDir);
    this.refreshPhase();
  }

  static async create(
    opts: SyncClientOptions,
    account: AccountService,
    registry: Registry,
    transcripts: TranscriptStore,
  ): Promise<SyncClient> {
    const state = await loadState(opts.dataDir);
    return new SyncClient(opts, account, registry, transcripts, state);
  }

  getStatus(): SyncStatus {
    this.refreshPhase();
    return SyncStatusSchema.parse({
      phase: this.phase,
      lastSyncedAt: this.state.lastSyncedAt,
      lastError: this.state.lastError,
      policy: this.state.policy,
      backend: {
        mode: this.mode,
        ...(this.baseUrl ? { baseUrl: this.baseUrl } : {}),
      },
    });
  }

  getPolicy(): SyncPolicy {
    return SyncPolicySchema.parse(this.state.policy);
  }

  async patchPolicy(body: unknown): Promise<SyncStatus> {
    const patch = SyncPolicyPatchSchema.parse(body);
    this.state.policy = SyncPolicySchema.parse({
      ...this.state.policy,
      ...patch,
    });
    await this.persistState();
    this.refreshPhase();
    return this.getStatus();
  }

  /**
   * Accept a sync run without blocking the HTTP handler / chat path.
   * Work continues in the background.
   */
  requestRun(body: unknown = {}): SyncRunResponse {
    const req = SyncRunRequestSchema.parse(body ?? {});
    this.refreshPhase();
    if (this.phase === "logged_out") {
      throw new AppError("UNAUTHORIZED", "请先登录后再同步", 401);
    }
    if (this.state.policy.paused) {
      this.phase = "paused";
      return { accepted: true, phase: "paused" };
    }
    if (this.running) {
      return { accepted: true, phase: "syncing" };
    }
    this.phase = "syncing";
    void this.runInBackground(req);
    return { accepted: true, phase: "syncing" };
  }

  /** Test / internal: await a full sync cycle. */
  async runNow(
    direction: SyncRunRequest["direction"] = "both",
  ): Promise<SyncStatus> {
    this.refreshPhase();
    if (this.phase === "logged_out") {
      throw new AppError("UNAUTHORIZED", "请先登录后再同步", 401);
    }
    if (this.state.policy.paused) {
      this.phase = "paused";
      return this.getStatus();
    }
    await this.executeSync(direction);
    return this.getStatus();
  }

  async deleteCloudData(body: unknown = {}): Promise<{
    deleted: true;
    keepLocal: boolean;
  }> {
    const parsed = DeleteCloudDataRequestSchema.parse(body ?? {});
    const keepLocal = parsed.keepLocal;
    const userId = await this.requireUserId();
    await this.backend.delete(userId, this.account.getAccessToken());
    // keepLocal=false is reserved; v1.x always retains local Workspace (F-SYNC-08).
    void keepLocal;
    this.state.lastError = null;
    this.state.lastSyncedAt = null;
    await this.persistState();
    return { deleted: true, keepLocal };
  }

  /** Snapshot of what would be pushed — for tests asserting F-SYNC-05. */
  async collectPushEntities(): Promise<SyncEntity[]> {
    return this.collectLocalEntities({ forPush: true });
  }

  private async runInBackground(req: SyncRunRequest): Promise<void> {
    try {
      await this.executeSync(req.direction);
    } catch {
      /* lastError already recorded */
    }
  }

  private async executeSync(
    direction: SyncRunRequest["direction"],
  ): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.phase = "syncing";
    this.state.lastError = null;
    try {
      const userId = await this.requireUserId();
      const doPull = direction === "pull" || direction === "both";
      const doPush = direction === "push" || direction === "both";

      if (doPull) {
        await this.pullAndMerge(userId);
      }
      if (doPush) {
        await this.pushLocal(userId);
      }

      this.state.lastSyncedAt = new Date().toISOString();
      this.state.lastError = null;
      await this.persistState();
      this.refreshPhase();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "同步失败，请稍后重试";
      this.state.lastError = message;
      this.phase = "error";
      await this.persistState();
    } finally {
      this.running = false;
      if (this.phase === "syncing") this.refreshPhase();
    }
  }

  private async pullAndMerge(userId: string): Promise<void> {
    if (!this.state.policy.syncWorkspaceMeta && this.state.policy.transcript === "off") {
      return;
    }
    const cloud = await this.backend.pull(userId, this.account.getAccessToken());
    if (!cloud) return;

    // forPush:false → never-synced local seed uses epoch so cloud wins (F-SYNC-03).
    const local = await this.collectLocalEntities({ forPush: false });
    const localMap = new Map(
      local.map((e) => [entityKey(e.kind, e.id), e] as const),
    );

    const order: SyncEntityKind[] = ["bot", "team", "project", "session", "transcript"];
    const sorted = [...cloud.entities]
      // 旧版云端实体（channel / thread_index 等未知 kind）pull 时忽略并计 skipped
      .filter((e) => SUPPORTED_PULL_KINDS.has(e.kind as SyncEntityKind))
      .sort(
        (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind),
      );

    for (const remote of sorted) {
      if (remote.kind === "transcript" && this.state.policy.transcript === "off") {
        continue;
      }
      if (
        remote.kind !== "transcript" &&
        !this.state.policy.syncWorkspaceMeta
      ) {
        continue;
      }
      const key = entityKey(remote.kind, remote.id);
      const mine = localMap.get(key);
      if (!mine || isNewer(remote, mine)) {
        await this.applyRemoteEntity(remote);
        this.state.revisions[key] = {
          revision: remote.revision,
          updatedAt: remote.updatedAt,
          hash: hashOf(remote.data),
        };
      }
    }
    await this.persistState();
  }

  private async pushLocal(userId: string): Promise<void> {
    const entities = await this.collectLocalEntities({ forPush: true });
    assertNoForbiddenSyncPayload(entities);

    const cloud = await this.backend.pull(userId, this.account.getAccessToken());
    const cloudMap = new Map(
      (cloud?.entities ?? []).map(
        (e) => [entityKey(e.kind, e.id), e] as const,
      ),
    );

    const merged = new Map(cloudMap);
    for (const local of entities) {
      const key = entityKey(local.kind, local.id);
      const remote = cloudMap.get(key);
      if (!remote || isNewer(local, remote) || !isNewer(remote, local)) {
        // Equal timestamps: prefer local on push after pull (LWW tie → local).
        if (!remote || !isNewer(remote, local)) {
          merged.set(key, local);
        }
      }
    }

    // Preserve remote-only entities we did not intentionally omit.
    const next = [...merged.values()];
    assertNoForbiddenSyncPayload(next);
    await this.backend.push(userId, next, this.account.getAccessToken());
  }

  private async collectLocalEntities(opts: {
    forPush: boolean;
  }): Promise<SyncEntity[]> {
    const out: SyncEntity[] = [];
    if (this.state.policy.syncWorkspaceMeta) {
      for (const bot of this.registry.listBots()) {
        out.push(
          this.stamp("bot", bot.id, sanitizeBot(bot), opts.forPush),
        );
      }
      for (const team of this.registry.listTeams()) {
        out.push(
          this.stamp("team", team.id, sanitizeTeam(team), opts.forPush),
        );
      }
      for (const project of this.registry.listProjects()) {
        out.push(
          this.stamp(
            "project",
            project.id,
            sanitizeProject(project),
            opts.forPush,
          ),
        );
      }
      for (const session of this.registry.listSessions()) {
        out.push(
          this.stamp("session", session.id, sanitizeSession(session), opts.forPush),
        );
      }
    }
    if (this.state.policy.transcript === "all") {
      const encrypt = this.state.policy.clientEncryptTranscript;
      const key = encrypt
        ? await loadOrCreateClientEncryptKey(this.opts.dataDir)
        : null;
      for (const sessionId of this.listKnownThreadIds()) {
        const lines = await this.transcripts.readAll(sessionId);
        // Transcripts never embed approval audit files; lines are chat/runtime only.
        const data =
          encrypt && key
            ? encryptTranscriptLines(lines, key)
            : { lines };
        out.push(this.stamp("transcript", sessionId, data, opts.forPush));
      }
    }
    return out;
  }

  private stamp(
    kind: SyncEntityKind,
    id: string,
    data: unknown,
    forPush: boolean,
  ): SyncEntity {
    const key = entityKey(kind, id);
    const hash = hashOf(data);
    const prev = this.state.revisions[key];
    let revision: number;
    let updatedAt: string;
    if (prev && prev.hash === hash) {
      revision = prev.revision;
      updatedAt = prev.updatedAt;
    } else if (prev) {
      revision = prev.revision + 1;
      updatedAt = new Date().toISOString();
      this.state.revisions[key] = { revision, updatedAt, hash };
    } else {
      // First sighting: epoch on pull-compare so cloud wins; wall-clock on push.
      revision = 1;
      updatedAt = forPush
        ? new Date().toISOString()
        : "1970-01-01T00:00:00.000Z";
      this.state.revisions[key] = { revision, updatedAt, hash };
    }
    return { kind, id, updatedAt, revision, data };
  }

  private async applyRemoteEntity(entity: SyncEntity): Promise<void> {
    switch (entity.kind) {
      case "bot": {
        const data = entity.data as BotMeta;
        const sanitized = sanitizeBot(data);
        const existing = this.registry.getBot(sanitized.id);
        const merged: BotMeta = {
          ...sanitized,
          // Keep local cwd; never import remote absolute paths.
          cwd: existing?.cwd,
        };
        if (existing) {
          await this.registry.patchBot(this.opts.dataDir, merged.id, {
            name: merged.name,
            engine: merged.engine,
            model: merged.model,
            prompt: merged.prompt,
            avatar: merged.avatar,
          });
        } else {
          await this.registry.createBot(this.opts.dataDir, merged);
        }
        break;
      }
      case "team": {
        const data = sanitizeTeam(entity.data as TeamMeta);
        const existing = this.registry.getTeam(data.id);
        if (existing) {
          await this.registry.patchTeam(this.opts.dataDir, data.id, {
            name: data.name,
            captainBotId: data.captainBotId,
            memberBotIds: data.memberBotIds,
          });
        } else {
          // Ensure captain/members exist; skip if deps missing (partial cloud).
          try {
            await this.registry.createTeam(this.opts.dataDir, data);
          } catch {
            /* bot deps may arrive in same batch out of order — retry after bots */
          }
        }
        break;
      }
      case "project": {
        const data = sanitizeProject(entity.data as Project);
        const existing = this.registry.getProject(data.id);
        if (existing) {
          await this.registry.patchProject(this.opts.dataDir, data.id, {
            name: data.name,
            sharedPrompt: data.sharedPrompt,
          });
        } else {
          await this.registry.createProject(this.opts.dataDir, {
            ...data,
            // Keep local cwd; never import remote absolute paths.
            cwd: undefined,
          });
        }
        break;
      }
      case "session": {
        const data = sanitizeSession(entity.data as SessionMeta);
        const existing = this.registry.getSession(data.id);
        if (existing) {
          await this.registry.patchSession(this.opts.dataDir, data.id, {
            name: data.name,
            pinned: data.pinned,
            archived: data.archived,
            extraPrompt: data.extraPrompt,
          });
        } else {
          try {
            await this.registry.createSession(this.opts.dataDir, {
              ...data,
              // Keep local cwd; never import remote absolute paths.
              cwd: undefined,
            });
          } catch {
            /* project/bot deps may arrive in same batch out of order */
          }
        }
        break;
      }
      case "transcript": {
        if (this.state.policy.transcript === "off") break;
        let lines: unknown[] = [];
        if (isEncryptedTranscriptPayload(entity.data)) {
          const key = await loadOrCreateClientEncryptKey(this.opts.dataDir);
          try {
            lines = decryptTranscriptLines(entity.data, key);
          } catch {
            throw new Error(
              "无法解密云端 transcript（缺少或密钥不匹配；见 BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY）",
            );
          }
        } else {
          const payload = entity.data as { lines?: unknown[] };
          lines = Array.isArray(payload.lines) ? payload.lines : [];
        }
        await this.transcripts.clear(entity.id);
        // 批量灌入：逐行 await 会每行各等一个 flush 窗口（N×100ms 级卡住）
        await this.transcripts.appendBatch(
          entity.id,
          lines as Parameters<TranscriptStore["append"]>[1][],
        );
        break;
      }
      default:
        // 旧版/未知 kind（channel、thread_index）：忽略，不计入合并
        break;
    }
  }

  private listKnownThreadIds(): string[] {
    return this.registry.listSessions().map((s) => s.id);
  }

  private async requireUserId(): Promise<string> {
    let status = this.account.getSessionStatus();
    if (!status.authenticated || !status.session) {
      throw new AppError("UNAUTHORIZED", "请先登录后再同步", 401);
    }
    if (!this.account.getAccessToken()) {
      try {
        await this.account.refresh({ refreshToken: status.session.refreshToken });
      } catch {
        throw new AppError("UNAUTHORIZED", "登录已过期，请重新登录", 401);
      }
      status = this.account.getSessionStatus();
      if (!status.session || !this.account.getAccessToken()) {
        throw new AppError("UNAUTHORIZED", "登录已过期，请重新登录", 401);
      }
    }
    return status.session.userId;
  }

  private refreshPhase(): void {
    const status = this.account.getSessionStatus();
    if (!status.authenticated) {
      this.phase = "logged_out";
      return;
    }
    if (this.running) {
      this.phase = "syncing";
      return;
    }
    if (this.state.policy.paused) {
      this.phase = "paused";
      return;
    }
    if (this.state.lastError) {
      this.phase = "error";
      return;
    }
    this.phase = "idle";
  }

  private async persistState(): Promise<void> {
    await writeJsonAtomic(
      dataPath(this.opts.dataDir, ...STATE_FILE),
      this.state,
    );
  }
}

function isNewer(a: SyncEntity, b: SyncEntity): boolean {
  const ta = Date.parse(a.updatedAt);
  const tb = Date.parse(b.updatedAt);
  if (ta !== tb) return ta > tb;
  return a.revision > b.revision;
}

function hashOf(data: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(data))
    .digest("hex")
    .slice(0, 16);
}

async function loadState(dataDir: string): Promise<SyncLocalState> {
  const raw = await readJsonState(dataDir);
  const policy = SyncPolicySchema.parse(raw?.policy ?? {});
  return {
    version: 1,
    policy: {
      paused: policy.paused,
      syncWorkspaceMeta: policy.syncWorkspaceMeta,
      transcript: policy.transcript,
      clientEncryptTranscript: policy.clientEncryptTranscript,
    },
    lastSyncedAt: raw?.lastSyncedAt ?? null,
    lastError: raw?.lastError ?? null,
    revisions: (raw?.revisions as Record<string, LocalRevision>) ?? {},
  };
}

async function readJsonState(
  dataDir: string,
): Promise<Partial<SyncLocalState> | null> {
  const { readJsonFile } = await import("../../persistence/json-store.js");
  return readJsonFile<Partial<SyncLocalState> | null>(
    dataPath(dataDir, ...STATE_FILE),
    null,
  );
}
