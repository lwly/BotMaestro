import { mkdir } from "node:fs/promises";
import type { BotMeta, Channel, TeamMeta } from "@botmaestro/protocol";
import { dataPath, readJsonFile, writeJsonAtomic } from "./json-store.js";

const DEFAULT_CHANNELS: Channel[] = [
  {
    id: "work",
    name: "工作",
    sharedPrompt: "本频道用于 bot 项目研发。",
    cwd: process.cwd(),
    botIds: ["eng", "review"],
    teamIds: ["squad-dev"],
  },
  {
    id: "personal",
    name: "个人",
    sharedPrompt: "学习与实验。",
    cwd: process.cwd(),
    botIds: ["eng"],
    teamIds: [],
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

export async function ensureSeedData(dataDir: string): Promise<void> {
  const channelsPath = dataPath(dataDir, "channels.json");
  const channels = await readJsonFile(channelsPath, null as Channel[] | null);
  if (!channels) {
    await writeJsonAtomic(channelsPath, DEFAULT_CHANNELS);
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
    await writeJsonAtomic(metaPath, { schemaVersion: 1 });
  }
}