import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import type { BotMeta, Project, SessionMeta, TeamMeta } from "@botmaestro/protocol";
import { dataPath, readJsonFile, writeJsonAtomic } from "./json-store.js";

const DEFAULT_PROJECTS: Project[] = [
  {
    id: "work",
    name: "工作",
    sharedPrompt: "本项目用于 bot 项目研发。",
    cwd: process.cwd(),
  },
  {
    id: "personal",
    name: "个人",
    sharedPrompt: "学习与实验。",
    cwd: process.cwd(),
  },
];

const DEFAULT_SESSIONS: SessionMeta[] = [
  {
    id: "sess-seed-work-eng",
    projectId: "work",
    targetType: "bot",
    targetId: "eng",
    name: "工程助手",
    createdAt: "2026-01-01T00:00:00.000Z",
    pinned: false,
    archived: false,
  },
  {
    id: "sess-seed-work-review",
    projectId: "work",
    targetType: "bot",
    targetId: "review",
    name: "代码评审",
    createdAt: "2026-01-01T00:00:00.000Z",
    pinned: false,
    archived: false,
  },
  {
    id: "sess-seed-work-squad-dev",
    projectId: "work",
    targetType: "team",
    targetId: "squad-dev",
    name: "研发小队",
    createdAt: "2026-01-01T00:00:00.000Z",
    pinned: false,
    archived: false,
  },
  {
    id: "sess-seed-personal-eng",
    projectId: "personal",
    targetType: "bot",
    targetId: "eng",
    name: "工程助手",
    createdAt: "2026-01-01T00:00:00.000Z",
    pinned: false,
    archived: false,
  },
];

const DEFAULT_BOTS: BotMeta[] = [
  {
    id: "eng",
    name: "工程助手",
    engine: "codex",
    model: "auto",
    prompt: "你是本项目的工程助手。",
  },
  {
    id: "review",
    name: "代码评审",
    engine: "codex",
    model: "auto",
    prompt: "你是代码评审 Bot，侧重只读分析与风险列表。",
  },
];

const DEFAULT_TEAMS: TeamMeta[] = [
  {
    id: "squad-dev",
    name: "研发小队",
    captainBotId: "eng",
    memberBotIds: ["review"],
  },
];

/**
 * 种子数据（幂等，只补缺省文件）。
 *
 * 版本感知：若存在旧版 channels.json（v0.5 数据），则不写 projects.json /
 * sessions.json（由 migrate-v06.ts 从旧数据迁移生成），仅补 Bot/Team 与
 * meta.json；meta.json 缺失时按是否为旧结构写对应 schemaVersion。
 */
export async function ensureSeedData(dataDir: string): Promise<void> {
  const legacyLayout = existsSync(dataPath(dataDir, "channels.json"));

  if (!legacyLayout) {
    const projectsPath = dataPath(dataDir, "projects.json");
    const projects = await readJsonFile(projectsPath, null as Project[] | null);
    if (!projects) {
      await writeJsonAtomic(projectsPath, DEFAULT_PROJECTS);
    }

    const sessionsPath = dataPath(dataDir, "sessions.json");
    const sessions = await readJsonFile(sessionsPath, null as SessionMeta[] | null);
    if (!sessions) {
      await writeJsonAtomic(sessionsPath, DEFAULT_SESSIONS);
    }
  }

  for (const bot of DEFAULT_BOTS) {
    const metaPath = dataPath(dataDir, "bots", bot.id, "meta.json");
    const existing = await readJsonFile(metaPath, null as BotMeta | null);
    if (!existing) {
      await mkdir(dataPath(dataDir, "bots", bot.id), { recursive: true });
      await writeJsonAtomic(metaPath, bot);
    }
  }

  for (const team of DEFAULT_TEAMS) {
    const metaPath = dataPath(dataDir, "teams", team.id, "meta.json");
    const existing = await readJsonFile(metaPath, null as TeamMeta | null);
    if (!existing) {
      await mkdir(dataPath(dataDir, "teams", team.id), { recursive: true });
      await writeJsonAtomic(metaPath, team);
    }
  }

  const metaPath = dataPath(dataDir, "meta.json");
  const meta = await readJsonFile(metaPath, null);
  if (!meta) {
    await writeJsonAtomic(metaPath, {
      schemaVersion: legacyLayout ? 1 : 2,
    });
  }
}
