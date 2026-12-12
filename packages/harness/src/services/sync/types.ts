/** Sync envelope for mock/remote backends (TECH §19 · OQ-12). */

/** v0.6：实体 kind channel→project、新增 session；旧 channel kind 由 pull 侧忽略。 */
export type SyncEntityKind =
  | "project"
  | "session"
  | "bot"
  | "team"
  | "transcript";

export interface SyncEntity {
  kind: SyncEntityKind;
  id: string;
  /** ISO-8601; LWW key with revision. */
  updatedAt: string;
  revision: number;
  data: unknown;
}

export interface CloudWorkspace {
  version: 1;
  userId: string;
  entities: SyncEntity[];
  updatedAt: string;
}

/** Sync 存储后端；mock 忽略 accessToken，remote 用它做 Bearer 鉴权。 */
export interface SyncBackend {
  pull(userId: string, accessToken: string | null): Promise<CloudWorkspace | null>;
  push(
    userId: string,
    entities: SyncEntity[],
    accessToken: string | null,
  ): Promise<CloudWorkspace>;
  delete(userId: string, accessToken: string | null): Promise<void>;
}

export interface LocalRevision {
  revision: number;
  updatedAt: string;
  hash: string;
}

export interface SyncLocalState {
  version: 1;
  policy: {
    paused: boolean;
    syncWorkspaceMeta: boolean;
    transcript: "off" | "selected" | "all";
    clientEncryptTranscript: boolean;
  };
  lastSyncedAt: string | null;
  lastError: string | null;
  /** key = `${kind}:${id}` */
  revisions: Record<string, LocalRevision>;
}

export function entityKey(kind: SyncEntityKind, id: string): string {
  return `${kind}:${id}`;
}
