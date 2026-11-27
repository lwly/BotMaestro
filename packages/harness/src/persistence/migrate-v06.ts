/**
 * v0.5 → v0.6 一次性数据迁移（PRD F-PJ-10 / TECH §4.3）。
 *
 * 迁移步骤（顺序敏感）：
 *   1. 校验输入 JSON（channels.json / meta.json）——任何解析失败抛 MigrationError，
 *      此时还未写任何文件（备份先行原则）。
 *   2. 整目录关键数据备份到 <dataDir>/backup-v0.5/。
 *   3. channels.json → projects.json（剥掉 botIds/teamIds 阵容字段）。
 *   4. 为旧频道阵容内每个 bot/team 生成默认 Session，并把
 *      threads/<旧 stem>.ndjson 重命名为 threads/<sessionId>.ndjson（消息条数不变）。
 *   5. 删除 channels.json，写 meta.json { schemaVersion: 2 }（幂等标记）。
 *
 * 幂等：schemaVersion >= 2 时直接跳过返回 null。
 */
import { existsSync } from "node:fs";
import { copyFile, cp, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  botThreadId,
  newSessionId,
  teamThreadId,
  threadIdToFileStem,
  type Project,
  type SessionMeta,
} from "@botmaestro/protocol";
import { dataPath, readJsonFile, writeJsonAtomic } from "./json-store.js";

export interface MigrationSummary {
  migratedAt: string;
  projectCount: number;
  sessionCount: number;
}

/** 迁移失败（如 JSON 损坏）：进程应进入只读恢复模式，不得覆盖旧数据。 */
export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationError";
  }
}

/** v0.5 旧 channels.json 结构（含阵容字段）。 */
interface LegacyChannel {
  id: string;
  name: string;
  sharedPrompt?: string;
  cwd?: string;
  botIds: string[];
  teamIds: string[];
}

interface LegacyMeta {
  schemaVersion?: number;
}

async function readSchemaVersion(dataDir: string): Promise<number | null> {
  const metaPath = dataPath(dataDir, "meta.json");
  if (!existsSync(metaPath)) return null;
  let raw: string;
  try {
    raw = await readFile(metaPath, "utf8");
  } catch (err) {
    throw new MigrationError(`读取 meta.json 失败：${String(err)}`);
  }
  try {
    const meta = JSON.parse(raw) as LegacyMeta;
    return typeof meta.schemaVersion === "number" ? meta.schemaVersion : null;
  } catch {
    throw new MigrationError("meta.json 已损坏（JSON 解析失败），已进入只读恢复模式");
  }
}

async function readLegacyChannels(dataDir: string): Promise<LegacyChannel[] | null> {
  const channelsPath = dataPath(dataDir, "channels.json");
  if (!existsSync(channelsPath)) return null;
  let raw: string;
  try {
    raw = await readFile(channelsPath, "utf8");
  } catch (err) {
    throw new MigrationError(`读取 channels.json 失败：${String(err)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new MigrationError(
      "channels.json 已损坏（JSON 解析失败），已进入只读恢复模式；旧数据已保留，请手工修复后重启",
    );
  }
  if (!Array.isArray(parsed)) {
    throw new MigrationError("channels.json 结构异常（应为数组），已进入只读恢复模式");
  }
  return parsed as LegacyChannel[];
}

async function readEntityName(
  dataDir: string,
  kind: "bots" | "teams",
  id: string,
): Promise<string | null> {
  const meta = await readJsonFile<{ name?: string } | null>(
    dataPath(dataDir, kind, id, "meta.json"),
    null,
  );
  return meta?.name ?? null;
}

async function backupLegacyData(dataDir: string): Promise<string> {
  const backupDir = dataPath(dataDir, "backup-v0.5");
  await mkdirIfMissing(backupDir);
  const channelsPath = dataPath(dataDir, "channels.json");
  if (existsSync(channelsPath)) {
    await copyFile(channelsPath, join(backupDir, "channels.json"));
  }
  const metaPath = dataPath(dataDir, "meta.json");
  if (existsSync(metaPath)) {
    await copyFile(metaPath, join(backupDir, "meta.json"));
  }
  for (const dir of ["threads", "bots", "teams"]) {
    const src = dataPath(dataDir, dir);
    if (existsSync(src)) {
      await cp(src, join(backupDir, dir), { recursive: true, force: true });
    }
  }
  return backupDir;
}

async function mkdirIfMissing(dir: string): Promise<void> {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
}

export async function migrateV06IfNeeded(
  dataDir: string,
): Promise<MigrationSummary | null> {
  const schemaVersion = await readSchemaVersion(dataDir);
  if (schemaVersion !== null && schemaVersion >= 2) {
    return null; // 已是 v0.6 结构，幂等跳过
  }

  const legacy = await readLegacyChannels(dataDir);
  if (!legacy) {
    // 无旧数据（全新安装或已迁移），仅补写幂等标记
    await writeJsonAtomic(dataPath(dataDir, "meta.json"), { schemaVersion: 2 });
    return null;
  }

  // ── 1. 在内存中构建全部目标数据（此阶段不写盘） ──────────────────────
  const now = new Date().toISOString();
  const projects: Project[] = legacy.map((ch) => ({
    id: ch.id,
    name: ch.name,
    ...(ch.sharedPrompt ? { sharedPrompt: ch.sharedPrompt } : {}),
    ...(ch.cwd ? { cwd: ch.cwd } : {}),
  }));

  const sessions: SessionMeta[] = [];
  const renames: Array<{ from: string; to: string }> = [];

  for (const ch of legacy) {
    for (const botId of ch.botIds ?? []) {
      const sessId = newSessionId();
      const oldStem = threadIdToFileStem(botThreadId(ch.id, botId));
      const from = dataPath(dataDir, "threads", `${oldStem}.ndjson`);
      if (existsSync(from)) {
        renames.push({
          from,
          to: dataPath(dataDir, "threads", `${sessId}.ndjson`),
        });
      }
      const botName = (await readEntityName(dataDir, "bots", botId)) ?? botId;
      sessions.push({
        id: sessId,
        projectId: ch.id,
        targetType: "bot",
        targetId: botId,
        name: botName,
        createdAt: now,
        pinned: false,
        archived: false,
      });
    }
    for (const teamId of ch.teamIds ?? []) {
      const sessId = newSessionId();
      const oldStem = threadIdToFileStem(teamThreadId(ch.id, teamId));
      const from = dataPath(dataDir, "threads", `${oldStem}.ndjson`);
      if (existsSync(from)) {
        renames.push({
          from,
          to: dataPath(dataDir, "threads", `${sessId}.ndjson`),
        });
      }
      const teamName = (await readEntityName(dataDir, "teams", teamId)) ?? teamId;
      sessions.push({
        id: sessId,
        projectId: ch.id,
        targetType: "team",
        targetId: teamId,
        name: teamName,
        createdAt: now,
        pinned: false,
        archived: false,
      });
    }
  }

  // ── 2. 备份先行：任何写盘动作前整目录备份 ────────────────────────────
  await backupLegacyData(dataDir);

  // ── 3. 落盘新结构 ───────────────────────────────────────────────────
  await writeJsonAtomic(dataPath(dataDir, "projects.json"), projects);
  await writeJsonAtomic(dataPath(dataDir, "sessions.json"), sessions);

  // ── 4. transcript 重命名继承（消息条数不变） ─────────────────────────
  for (const { from, to } of renames) {
    await rename(from, to);
  }

  // ── 5. 删除旧 channels.json，写幂等标记 ─────────────────────────────
  await rm(dataPath(dataDir, "channels.json"), { force: true });
  await writeJsonAtomic(dataPath(dataDir, "meta.json"), { schemaVersion: 2 });

  return {
    migratedAt: now,
    projectCount: projects.length,
    sessionCount: sessions.length,
  };
}
