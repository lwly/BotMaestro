import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MigrationError,
  migrateV06IfNeeded,
} from "../src/persistence/migrate-v06.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";

/** 构造一个 v0.5 旧结构数据目录（channels.json + 旧命名 transcript）。 */
async function seedLegacyData(dataDir: string): Promise<void> {
  await ensureDataLayout(dataDir);
  const channels = [
    {
      id: "work",
      name: "工作",
      sharedPrompt: "旧频道指令",
      cwd: "/tmp/legacy-work",
      botIds: ["eng", "review"],
      teamIds: ["squad-dev"],
    },
    {
      id: "side",
      name: "闲聊",
      botIds: [],
      teamIds: [],
    },
  ];
  await writeFile(
    join(dataDir, "channels.json"),
    JSON.stringify(channels, null, 2),
  );
  await writeFile(join(dataDir, "meta.json"), JSON.stringify({ schemaVersion: 1 }));

  await mkdir(join(dataDir, "bots", "eng"), { recursive: true });
  await writeFile(
    join(dataDir, "bots", "eng", "meta.json"),
    JSON.stringify({ id: "eng", name: "工程助手", engine: "codex" }),
  );
  await mkdir(join(dataDir, "bots", "review"), { recursive: true });
  await writeFile(
    join(dataDir, "bots", "review", "meta.json"),
    JSON.stringify({ id: "review", name: "代码评审", engine: "codex" }),
  );
  await mkdir(join(dataDir, "teams", "squad-dev"), { recursive: true });
  await writeFile(
    join(dataDir, "teams", "squad-dev", "meta.json"),
    JSON.stringify({
      id: "squad-dev",
      name: "研发小队",
      captainBotId: "eng",
      memberBotIds: ["review"],
    }),
  );

  // 旧命名 transcript：work:eng → work_eng.ndjson；team:work:squad-dev → team_work_squad-dev.ndjson
  const engLines = [
    JSON.stringify({ kind: "message", role: "user", text: "第一轮", ts: "1" }),
    JSON.stringify({ kind: "message", role: "assistant", text: "回复一", ts: "2" }),
  ];
  await writeFile(join(dataDir, "threads", "work_eng.ndjson"), engLines.join("\n") + "\n");
  const teamLines = [
    JSON.stringify({ kind: "message", role: "user", text: "小队任务", ts: "1" }),
  ];
  await writeFile(
    join(dataDir, "threads", "team_work_squad-dev.ndjson"),
    teamLines.join("\n") + "\n",
  );
}

describe("migrateV06IfNeeded", () => {
  it("migrates channels → projects + sessions, renames transcripts, backs up", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-mig-"));
    await seedLegacyData(dataDir);

    const summary = await migrateV06IfNeeded(dataDir);
    expect(summary).not.toBeNull();
    expect(summary!.projectCount).toBe(2);
    expect(summary!.sessionCount).toBe(3); // work: eng+review+squad-dev；side 无阵容不生成（OQ-N6）

    // projects.json 生成，阵容字段被剥离
    const projects = JSON.parse(
      await readFile(join(dataDir, "projects.json"), "utf8"),
    ) as { id: string; name: string; botIds?: string[] }[];
    const work = projects.find((p) => p.id === "work")!;
    expect(work.name).toBe("工作");
    expect(work.sharedPrompt).toBe("旧频道指令");
    expect("botIds" in work).toBe(false);
    expect("teamIds" in work).toBe(false);
    expect(projects.some((p) => p.id === "side")).toBe(true);

    // sessions.json 生成：bot 会话名取 Bot 名、team 会话名取小队名
    const sessions = JSON.parse(
      await readFile(join(dataDir, "sessions.json"), "utf8"),
    ) as {
      id: string;
      projectId: string;
      targetType: string;
      targetId: string;
      name: string;
    }[];
    const engSession = sessions.find(
      (s) => s.projectId === "work" && s.targetType === "bot" && s.targetId === "eng",
    )!;
    expect(engSession.name).toBe("工程助手");
    expect(engSession.id).not.toContain(":");
    const teamSession = sessions.find(
      (s) => s.projectId === "work" && s.targetType === "team",
    )!;
    expect(teamSession.name).toBe("研发小队");
    expect(sessions.every((s) => s.projectId !== "side")).toBe(true);

    // transcript 重命名继承：旧文件消失，新文件存在，行数一致
    expect(existsSync(join(dataDir, "threads", "work_eng.ndjson"))).toBe(false);
    expect(existsSync(join(dataDir, "threads", "team_work_squad-dev.ndjson"))).toBe(false);
    const newEngRaw = await readFile(
      join(dataDir, "threads", `${engSession.id}.ndjson`),
      "utf8",
    );
    expect(newEngRaw.trim().split("\n")).toHaveLength(2);
    const newTeamRaw = await readFile(
      join(dataDir, "threads", `${teamSession.id}.ndjson`),
      "utf8",
    );
    expect(newTeamRaw.trim().split("\n")).toHaveLength(1);

    // 旧 channels.json 删除、幂等标记写 2、备份目录存在
    expect(existsSync(join(dataDir, "channels.json"))).toBe(false);
    const meta = JSON.parse(await readFile(join(dataDir, "meta.json"), "utf8")) as {
      schemaVersion: number;
    };
    expect(meta.schemaVersion).toBe(2);
    expect(existsSync(join(dataDir, "backup-v0.5", "channels.json"))).toBe(true);
    expect(existsSync(join(dataDir, "backup-v0.5", "threads", "work_eng.ndjson"))).toBe(
      true,
    );

    // 迁移后的数据可被新 Registry 打开并对话寻址
    await ensureSeedData(dataDir);
    const ctx = await AppContext.create(loadConfig({ dataDir }));
    expect(ctx.registry.listProjects().length).toBe(2);
    expect(ctx.registry.requireSession(engSession.id).targetId).toBe("eng");
    const app = createApp(ctx);
    const hist = await app.request(`/transcripts/${engSession.id}`);
    expect(((await hist.json()) as { lines: unknown[] }).lines).toHaveLength(2);
  });

  it("is idempotent on second run (schemaVersion=2)", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-mig-idem-"));
    await seedLegacyData(dataDir);
    const first = await migrateV06IfNeeded(dataDir);
    expect(first).not.toBeNull();
    const second = await migrateV06IfNeeded(dataDir);
    expect(second).toBeNull();
    // 二次运行不改动数据
    const sessions = JSON.parse(
      await readFile(join(dataDir, "sessions.json"), "utf8"),
    ) as unknown[];
    expect(sessions).toHaveLength(3);
  });

  it("does not seed new layout over legacy data before migration", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-mig-seed-"));
    await seedLegacyData(dataDir);
    // main.ts 启动序：seed → migrate；seed 不得为旧结构目录写 projects.json
    await ensureSeedData(dataDir);
    expect(existsSync(join(dataDir, "projects.json"))).toBe(false);
    const summary = await migrateV06IfNeeded(dataDir);
    expect(summary?.projectCount).toBe(2);
  });

  it("corrupt channels.json → MigrationError, nothing written (只读恢复)", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-mig-bad-"));
    await seedLegacyData(dataDir);
    await writeFile(join(dataDir, "channels.json"), "{ broken json!!");

    await expect(migrateV06IfNeeded(dataDir)).rejects.toBeInstanceOf(MigrationError);
    // 不写任何新文件、不删旧文件
    expect(existsSync(join(dataDir, "projects.json"))).toBe(false);
    expect(existsSync(join(dataDir, "sessions.json"))).toBe(false);
    expect(existsSync(join(dataDir, "channels.json"))).toBe(true);
    expect(existsSync(join(dataDir, "threads", "work_eng.ndjson"))).toBe(true);
  });
});
