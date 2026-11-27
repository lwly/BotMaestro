/**
 * Strip fields that must never leave the machine (F-SYNC-05 / TECH §19.2).
 * Approvals audit, engine keys, CLI paths, and local cwd absolute paths.
 */
import type { BotMeta, Project, SessionMeta, TeamMeta } from "@botmaestro/protocol";

/** Keys that must never appear in a Sync push payload. */
export const FORBIDDEN_SYNC_KEYS = [
  "accessToken",
  "refreshToken",
  "password",
  "passwordHash",
  "engineApiKeys",
  "enginePaths",
  "cliPath",
  "cliPaths",
  "vaultKey",
  "approval",
  "approvals",
  "approvalRules",
  "pathPrefixes",
  "cwd",
  "globalCwd",
] as const;

export type ForbiddenSyncKey = (typeof FORBIDDEN_SYNC_KEYS)[number];

/** 项目上云前剥掉本地绝对路径 cwd；其余字段（含项目指令 sharedPrompt）可上云。 */
export function sanitizeProject(project: Project): Omit<Project, "cwd"> & {
  cwd?: undefined;
} {
  const { cwd: _cwd, ...rest } = project;
  return rest;
}

/**
 * Session 上云前剥掉本地绝对路径 cwd（对齐 project/bot）；
 * 其余字段（含 extraPrompt 附加指令）可上云。
 */
export function sanitizeSession(
  session: SessionMeta,
): Omit<SessionMeta, "cwd"> & {
  cwd?: undefined;
} {
  const { cwd: _cwd, ...rest } = session;
  return rest;
}

export function sanitizeBot(bot: BotMeta): Omit<BotMeta, "cwd"> & {
  cwd?: undefined;
} {
  const { cwd: _cwd, ...rest } = bot;
  return rest;
}

export function sanitizeTeam(team: TeamMeta): TeamMeta {
  return {
    id: team.id,
    name: team.name,
    captainBotId: team.captainBotId,
    memberBotIds: [...team.memberBotIds],
  };
}

/**
 * Deep-scan a JSON-serializable value; returns forbidden key hits.
 * Used by unit tests to lock F-SYNC-05.
 */
export function findForbiddenSyncKeys(
  value: unknown,
  path = "",
): string[] {
  const hits: string[] = [];
  if (value === null || value === undefined) return hits;
  if (Array.isArray(value)) {
    value.forEach((item, i) => {
      hits.push(...findForbiddenSyncKeys(item, `${path}[${i}]`));
    });
    return hits;
  }
  if (typeof value !== "object") return hits;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const here = path ? `${path}.${k}` : k;
    if ((FORBIDDEN_SYNC_KEYS as readonly string[]).includes(k)) {
      hits.push(here);
    }
    // Never sync approval audit blobs by kind/path naming.
    if (
      k === "kind" &&
      typeof v === "string" &&
      (v === "approval" || v === "approvals")
    ) {
      hits.push(here);
    }
    hits.push(...findForbiddenSyncKeys(v, here));
  }
  return hits;
}

export function assertNoForbiddenSyncPayload(payload: unknown): void {
  const hits = findForbiddenSyncKeys(payload);
  if (hits.length > 0) {
    throw new Error(`禁止上云字段出现在 Sync 载荷：${hits.join(", ")}`);
  }
}
