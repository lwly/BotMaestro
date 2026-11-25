/** Sync envelope for mock/remote backends (TECH §19 · OQ-12). */

export type SyncEntityKind =
  | "channel"
  | "bot"
  | "team"
  | "thread_index"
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
