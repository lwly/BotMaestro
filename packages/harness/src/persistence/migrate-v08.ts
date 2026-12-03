/**
 * v0.7 → v0.8 一次性数据迁移（M5-1 会话解耦标记）。
 *
 * 变更内容：SessionMeta 新增可选字段 taskHostOf（会话承载的任务 id，双向绑定）。
 * 旧数据无标记，回填策略：按 tasks.json 的 {sessionId → taskId} 反查补写。
 *
 * 迁移步骤（备份先行原则）：
 *   1. 读 meta.json schemaVersion；>= 3（v0.8）幂等跳过。
 *   2. 读 sessions.json / tasks.json——任何解析失败抛 MigrationError，
 *      此时还未写任何文件。
 *   3. 有回填时备份 sessions.json / tasks.json 到 <dataDir>/backup-v0.7/。
 *   4. 回填 taskHostOf 并落盘，写 meta.json { schemaVersion: 3 }（幂等标记）。
 *
 * 说明：即使任务已终结（done/discarded）也回填标记——宿主身份校验只拦截
 * 未终结任务，终结任务的宿主会话仍可正常删除/更换对象。
 */
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataPath, readJsonFile, writeJsonAtomic } from "./json-store.js";
import { MigrationError } from "./migrate-v06.js";

export interface MigrationV08Summary {
  migratedAt: string;
  backfilledSessions: number;
}

interface LegacyMeta {
  schemaVersion?: number;
}

/** tasks.json 结构（只关心反查映射所需字段）。 */
interface TasksFileMinimal {
  version?: number;
  tasks?: Array<{ id?: string; sessionId?: string }>;
}

export async function migrateV08IfNeeded(
  dataDir: string,
): Promise<MigrationV08Summary | null> {
  // ── 1. 读幂等标记 ──────────────────────────────────────────────────
  const metaPath = dataPath(dataDir, "meta.json");
  let schemaVersion: number | null = null;
  if (existsSync(metaPath)) {
    let raw: string;
    try {
      raw = await readFile(metaPath, "utf8");
    } catch (err) {
      throw new MigrationError(`读取 meta.json 失败：${String(err)}`);
    }
    try {
      const meta = JSON.parse(raw) as LegacyMeta;
      schemaVersion = typeof meta.schemaVersion === "number" ? meta.schemaVersion : null;
    } catch {
      throw new MigrationError("meta.json 已损坏（JSON 解析失败），已进入只读恢复模式");
    }
  }
  if (schemaVersion !== null && schemaVersion >= 3) {
    return null; // 已是 v0.8 结构，幂等跳过
  }

  // ── 2. 结构读取（失败即抛，尚未写盘） ──────────────────────────────
  const sessions = await readJsonFile<Array<Record<string, unknown>>>(
    dataPath(dataDir, "sessions.json"),
    [],
  );
  const tasksFile = await readJsonFile<TasksFileMinimal>(dataPath(dataDir, "tasks.json"), {});
  if (!Array.isArray(sessions)) {
    throw new MigrationError("sessions.json 结构异常（应为数组），已进入只读恢复模式");
  }

  const taskIdBySession = new Map<string, string>();
  for (const task of tasksFile.tasks ?? []) {
    if (task && typeof task.id === "string" && typeof task.sessionId === "string") {
      taskIdBySession.set(task.sessionId, task.id);
    }
  }

  let backfilled = 0;
  for (const session of sessions) {
    if (
      session &&
      typeof session.id === "string" &&
      !session.taskHostOf
    ) {
      const taskId = taskIdBySession.get(session.id);
      if (taskId) {
        session.taskHostOf = taskId;
        backfilled += 1;
      }
    }
  }

  // ── 3. 无回填数据：仅推进幂等标记 ──────────────────────────────────
  if (backfilled === 0) {
    await writeJsonAtomic(metaPath, { schemaVersion: 3 });
    return null;
  }

  // ── 4. 备份先行，再落盘 ────────────────────────────────────────────
  const backupDir = dataPath(dataDir, "backup-v0.7");
  await mkdir(backupDir, { recursive: true });
  for (const name of ["sessions.json", "tasks.json"]) {
    const src = dataPath(dataDir, name);
    if (existsSync(src)) {
      await copyFile(src, join(backupDir, name));
    }
  }
  await writeJsonAtomic(dataPath(dataDir, "sessions.json"), sessions);
  await writeJsonAtomic(metaPath, { schemaVersion: 3 });

  return { migratedAt: new Date().toISOString(), backfilledSessions: backfilled };
}
