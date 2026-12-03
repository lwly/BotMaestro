import { execFile as execFileCb } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "../src/http/middleware/error-handler.js";
import { Registry } from "../src/domain/registry.js";
import { buildBotSessionTurnContext } from "../src/domain/turn-context.js";
import { TranscriptStore } from "../src/persistence/transcript-store.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { migrateV08IfNeeded } from "../src/persistence/migrate-v08.js";
import { SessionService } from "../src/services/session-service.js";
import { TaskService } from "../src/services/task-service.js";

/**
 * M5-1 验收测试（QA 独立验证）：setup/check 两阶段 + worktree 真绑定 +
 * 会话解耦标记 + v0.8 回填迁移。
 *
 * fixture：临时 git 主仓库 + 临时 dataDir，直接实例化
 * Registry / SessionService / TaskService（不经 HTTP 层，聚焦服务行为）。
 */

const execFile = promisify(execFileCb);

// 多次 git 子进程 + 多次服务重启，放宽单测超时（并行负载下 5s 默认值不够）
vi.setConfig({ testTimeout: 30_000 });

/** 在临时目录建主仓库：main 分支 + 本地 git 身份 + 一个初始提交。 */
async function initMainRepo(baseDir: string): Promise<string> {
  const repoDir = join(baseDir, "repo");
  await mkdir(repoDir, { recursive: true });
  const git = async (args: string[], cwd = repoDir) =>
    (await execFile("git", args, { cwd })).stdout;
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "qa-bot"]);
  await git(["config", "user.email", "qa-bot@example.com"]);
  await writeFile(join(repoDir, "README.md"), "base\n");
  await git(["add", "."]);
  await git(["commit", "-m", "init"]);
  return repoDir;
}

interface Harness {
  reg: Registry;
  sessions: SessionService;
  tasks: TaskService;
}

async function bootServices(dataDir: string): Promise<Harness> {
  await ensureDataLayout(dataDir);
  const reg = await Registry.load(dataDir);
  // 幂等创建（同一 dataDir 重复 boot 模拟重启）
  if (!reg.getProject("proj")) {
    await reg.createProject(dataDir, { id: "proj", name: "测试项目" });
  }
  if (!reg.getBot("bot-1")) {
    await reg.createBot(dataDir, { id: "bot-1", name: "执行 Bot", engine: "codex" });
  }
  if (!reg.getBot("bot-2")) {
    await reg.createBot(dataDir, { id: "bot-2", name: "备用 Bot", engine: "codex" });
  }
  const sessions = new SessionService(reg, dataDir, new TranscriptStore(dataDir));
  const tasks = new TaskService(dataDir, sessions);
  sessions.setTaskHostGuard((sessionId, action) => tasks.guardTaskHost(sessionId, action));
  await tasks.load();
  return { reg, sessions, tasks };
}

async function readTasksFile(dataDir: string) {
  return JSON.parse(await readFile(join(dataDir, "tasks.json"), "utf8")) as {
    tasks: Array<Record<string, unknown>>;
  };
}

describe("M5-1 · setup/check 两阶段", () => {
  it("setup 后 worktree 就绪、setupState=prepared，回合 cwd 落在 workspace.dir", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-m5qa-"));
    const repoDir = await initMainRepo(baseDir);
    const dataDir = join(baseDir, "data");
    const { reg, tasks } = await bootServices(dataDir);

    const task = await tasks.create({
      projectId: "proj",
      title: "验收任务一",
      targetId: "bot-1",
    });
    const prepared = await tasks.setup(task.id, { repoDir });

    // 状态不变（仍 pending），两阶段标记推进到 prepared
    expect(prepared.status).toBe("pending");
    expect(prepared.setupState).toBe("prepared");
    const ws = prepared.workspace!;
    expect(ws.kind).toBe("worktree");
    expect(existsSync(ws.dir)).toBe(true);
    expect(ws.baseSha).not.toBe("");
    expect(ws.mainRepoDir).toBe(repoDir);

    // 宿主会话 cwd 已同步写为 workspace.dir（持久化兜底）
    const session = reg.getSession(task.sessionId)!;
    expect(session.cwd).toBe(ws.dir);

    // 回合 cwd 注入点：dispatch 传 workspace.dir → ctx.cwd == worktree；
    // 不传时回落 session.cwd 也等于 worktree（双保险）。
    const ctxInjected = buildBotSessionTurnContext(
      reg,
      session,
      "干活",
      undefined,
      undefined,
      ws.dir,
    );
    expect(ctxInjected.cwd).toBe(ws.dir);
    const ctxFallback = buildBotSessionTurnContext(reg, session, "干活");
    expect(ctxFallback.cwd).toBe(ws.dir);
  });

  it("check 预检通过才 running：baseSha 失效 / worktree 目录缺失 → 409 CONFLICT 且任务不进 running", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-m5qa-"));
    const repoDir = await initMainRepo(baseDir);
    const dataDir = join(baseDir, "data");
    const svcA = await bootServices(dataDir);

    // 场景 1：登记簿 baseSha 被篡改（仓库历史被重写等价场景）
    const t1 = await svcA.tasks.create({
      projectId: "proj",
      title: "基线失效任务",
      targetId: "bot-1",
    });
    await svcA.tasks.setup(t1.id, { repoDir });

    const file = await readTasksFile(dataDir);
    const raw1 = file.tasks.find((t) => t.id === t1.id)!;
    const wsRaw = raw1.workspace as { baseSha: string };
    expect(wsRaw.baseSha).not.toBe("");
    wsRaw.baseSha = "0".repeat(40); // 指向不存在的提交
    await writeFile(join(dataDir, "tasks.json"), JSON.stringify(file));

    // 新实例从盘上加载（模拟重启后 check）
    const svcB = await bootServices(dataDir);
    await expect(svcB.tasks.check(t1.id)).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
    });
    // 任务不进 running：停留 pending/prepared，可修复后重试
    const after1 = (await readTasksFile(dataDir)).tasks.find((t) => t.id === t1.id)!;
    expect(after1.status).toBe("pending");
    expect(after1.setupState).toBe("prepared");
    expect(after1.startedAt).toBeUndefined();

    // 场景 2：worktree 目录被外部删除
    const t2 = await svcA.tasks.create({
      projectId: "proj",
      title: "目录缺失任务",
      targetId: "bot-1",
    });
    await svcA.tasks.setup(t2.id, { repoDir });
    const ws2 = svcA.tasks.get(t2.id).workspace!;
    await rm(ws2.dir, { recursive: true, force: true });
    const svcC = await bootServices(dataDir);
    await expect(svcC.tasks.check(t2.id)).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
    });
    expect(svcC.tasks.get(t2.id).status).toBe("pending");

    // 正常对照：预检通过 → running + setupState=checked
    const t3 = await svcA.tasks.create({
      projectId: "proj",
      title: "正常启动任务",
      targetId: "bot-1",
    });
    await svcA.tasks.setup(t3.id, { repoDir });
    const running = await svcA.tasks.check(t3.id);
    expect(running.status).toBe("running");
    expect(running.setupState).toBe("checked");
    expect(running.startedAt).toBeDefined();
  });
});

describe("M5-1 · computeChange 统计", () => {
  it("commits/dirtyFiles/diffStat 与手造提交一致，且缓存落盘", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-m5qa-"));
    const repoDir = await initMainRepo(baseDir);
    const dataDir = join(baseDir, "data");
    const { tasks } = await bootServices(dataDir);

    const task = await tasks.create({
      projectId: "proj",
      title: "统计任务",
      targetId: "bot-1",
    });
    await tasks.setup(task.id, { repoDir });
    const checked = await tasks.check(task.id);
    const ws = checked.workspace!;

    // 基线统计：空
    expect(checked.change).toEqual({ commits: 0, dirtyFiles: 0, diffStat: [] });

    // 手造 2 个提交（a.txt +3，b.txt +2）+ 1 个未跟踪脏文件
    const git = async (args: string[]) =>
      (await execFile("git", args, { cwd: ws.dir })).stdout;
    await writeFile(join(ws.dir, "a.txt"), "l1\nl2\nl3\n");
    await git(["add", "a.txt"]);
    await git(["commit", "-m", "add a"]);
    await writeFile(join(ws.dir, "b.txt"), "x1\nx2\n");
    await git(["add", "b.txt"]);
    await git(["commit", "-m", "add b"]);
    await writeFile(join(ws.dir, "scratch.txt"), "dirty\n");

    const change = await tasks.computeChange(task.id);
    expect(change.commits).toBe(2);
    expect(change.dirtyFiles).toBe(1);
    expect(change.diffStat).toHaveLength(2);
    const a = change.diffStat.find((s) => s.path === "a.txt")!;
    const b = change.diffStat.find((s) => s.path === "b.txt")!;
    expect(a).toEqual({ path: "a.txt", additions: 3, deletions: 0 });
    expect(b).toEqual({ path: "b.txt", additions: 2, deletions: 0 });

    // 缓存落盘（看板读取 tasks.json）
    const persisted = (await readTasksFile(dataDir)).tasks.find(
      (t) => t.id === task.id,
    )! as { change?: { commits: number } };
    expect(persisted.change?.commits).toBe(2);
  });
});

describe("M5-1 · review accept 合并清理", () => {
  it("accept 后主仓库含 merge commit、worktree 目录清理、分支删除、会话 cwd 回落", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-m5qa-"));
    const repoDir = await initMainRepo(baseDir);
    const dataDir = join(baseDir, "data");
    const { reg, tasks } = await bootServices(dataDir);

    const task = await tasks.create({
      projectId: "proj",
      title: "合并任务",
      targetId: "bot-1",
    });
    await tasks.setup(task.id, { repoDir });
    const running = await tasks.check(task.id);
    const ws = running.workspace!;

    // worktree 内产出提交
    await writeFile(join(ws.dir, "feature.txt"), "feat\n");
    await execFile("git", ["add", "."], { cwd: ws.dir });
    await execFile("git", ["commit", "-m", "feature"], { cwd: ws.dir });

    const result = await tasks.review(task.id, "accept");
    expect(result.task.status).toBe("done");
    expect(result.merge).toBeDefined();
    const merge = result.merge!;
    expect(merge.repoDir).toBe(repoDir);
    expect(merge.worktreeRemoved).toBe(true);

    // merge --no-ff：主仓库 HEAD 是双亲合并提交，含任务分支的文件
    const git = async (args: string[]) =>
      (await execFile("git", args, { cwd: repoDir })).stdout;
    const head = (await git(["rev-parse", "HEAD"])).trim();
    expect(merge.mergeCommit).toBe(head);
    const parents = (await git(["log", "-1", "--format=%P", head])).trim().split(/\s+/);
    expect(parents).toHaveLength(2);
    expect(existsSync(join(repoDir, "feature.txt"))).toBe(true);

    // worktree 目录清理 + 分支删除
    expect(existsSync(ws.dir)).toBe(false);
    const branches = await git(["branch", "--list", ws.branch]);
    expect(branches.trim()).toBe("");

    // 宿主会话 cwd 回落（清除，不再指向已删除目录）
    const session = reg.getSession(task.sessionId)!;
    expect(session.cwd).toBeUndefined();
  });
});

describe("M5-1 · 登记簿残留恢复（7a20d31 修复回归）", () => {
  it("登记失效/目录外部删除后重新 setup 重建成功，setup↔check 不再死循环", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-m5qa-"));
    const repoDir = await initMainRepo(baseDir);
    const dataDir = join(baseDir, "data");
    const { tasks } = await bootServices(dataDir);

    const task = await tasks.create({
      projectId: "proj",
      title: "恢复路径任务",
      targetId: "bot-1",
    });
    await tasks.setup(task.id, { repoDir });
    const ws = tasks.get(task.id).workspace!;
    const shortId = task.id.replace(/^task-/, "").slice(0, 8);

    // worktree 内产出已提交工作（重建后须保留）
    await writeFile(join(ws.dir, "wip.txt"), "keep me\n");
    await execFile("git", ["add", "."], { cwd: ws.dir });
    await execFile("git", ["commit", "-m", "wip"], { cwd: ws.dir });

    // 场景 A：目录仍在但 git 登记被挪用（删除主仓库 .git/worktrees 元数据）
    // → 旧实现 setup 原样复用未登记目录 → check 409 → 死循环
    await rm(join(repoDir, ".git", "worktrees", shortId), { recursive: true, force: true });
    const reSetupA = await tasks.setup(task.id, { repoDir }); // 不得抛错
    expect(reSetupA.workspace!.dir).toBe(ws.dir);
    expect(existsSync(join(ws.dir, "wip.txt"))).toBe(true); // 分支 checkout，已提交工作保留

    // 场景 B：目录被外部 rm -rf（git 登记残留）→ check 原本提示「重新 setup」
    // → 重新 setup 必须能真正重建（旧实现同一死锁点）
    await rm(ws.dir, { recursive: true, force: true });
    const reSetupB = await tasks.setup(task.id, { repoDir }); // 不得抛错
    expect(reSetupB.workspace!.dir).toBe(ws.dir);

    // 恢复后 check 预检通过 → running（死循环消除的最终判定）
    const running = await tasks.check(task.id);
    expect(running.status).toBe("running");
    expect(existsSync(join(ws.dir, "wip.txt"))).toBe(true);

    // 最终状态：目录确实重新登记在主仓库 worktree 列表
    const list = (await execFile("git", ["worktree", "list", "--porcelain"], { cwd: repoDir })).stdout;
    expect(list).toContain(ws.dir);
  });
});

describe("M5-1 · 依赖分支继承与 revise 重建", () => {
  it("deps 带分支时 setup 继承依赖提交；revise 后 worktree 按原分支重建保留工作", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-m5qa-"));
    const repoDir = await initMainRepo(baseDir);
    const dataDir = join(baseDir, "data");
    const { tasks } = await bootServices(dataDir);

    // 依赖任务 A：inplace（无 repoDir）→ running → accept → done（无合并步骤）
    const depTask = await tasks.create({
      projectId: "proj",
      title: "依赖任务",
      targetId: "bot-1",
    });
    await tasks.setup(depTask.id);
    expect(tasks.get(depTask.id).workspace!.kind).toBe("inplace");
    await tasks.check(depTask.id);
    await tasks.review(depTask.id, "accept");
    expect(tasks.get(depTask.id).status).toBe("done");

    // 主仓库造一个 dep-feature 分支（含主分支没有的提交）
    const git = async (args: string[]) =>
      (await execFile("git", args, { cwd: repoDir })).stdout;
    await writeFile(join(repoDir, "depfile.txt"), "from-dep\n");
    await git(["add", "."]);
    await git(["commit", "-m", "dep commit"]);
    await git(["branch", "dep-feature"]);
    await git(["reset", "--hard", "HEAD~1"]); // 主分支回退，提交只留在 dep-feature
    expect(existsSync(join(repoDir, "depfile.txt"))).toBe(false);

    // 任务 B 依赖 A（分支 dep-feature）：setup 后 worktree 含依赖提交
    const taskB = await tasks.create({
      projectId: "proj",
      title: "继承任务",
      targetId: "bot-1",
      deps: [{ taskId: depTask.id, branch: "dep-feature" }],
    });
    await tasks.setup(taskB.id, { repoDir });
    const wsB = tasks.get(taskB.id).workspace!;
    expect(existsSync(join(wsB.dir, "depfile.txt"))).toBe(true);
    // 继承动作本身产生 merge --no-ff 提交（在 worktree 内查看相对主分支的新提交）
    const inheritLog = (
      await execFile("git", ["log", "--format=%s", "main..HEAD"], { cwd: wsB.dir })
    ).stdout;
    expect(inheritLog).toContain("继承依赖");

    // B 产出自己的提交后 worktree 目录被清掉 → revise 按登记分支重建
    await tasks.check(taskB.id);
    await writeFile(join(wsB.dir, "own.txt"), "own\n");
    await execFile("git", ["add", "."], { cwd: wsB.dir });
    await execFile("git", ["commit", "-m", "own commit"], { cwd: wsB.dir });
    await rm(wsB.dir, { recursive: true, force: true });

    const revised = await tasks.review(taskB.id, "revise");
    expect(revised.task.status).toBe("running");
    const wsRebuilt = revised.task.workspace!;
    expect(wsRebuilt.dir).toBe(wsB.dir);
    expect(wsRebuilt.branch).toBe(wsB.branch);
    expect(existsSync(wsRebuilt.dir)).toBe(true);
    // 既有工作（依赖继承 + 自身提交）都保留
    expect(existsSync(join(wsRebuilt.dir, "depfile.txt"))).toBe(true);
    expect(existsSync(join(wsRebuilt.dir, "own.txt"))).toBe(true);
  });
});

describe("M5-1 · 宿主会话解耦守卫", () => {
  it("删除/更换未终结任务宿主会话 → 409 REFERENCED；任务终结后放行", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-m5qa-"));
    const repoDir = await initMainRepo(baseDir);
    const dataDir = join(baseDir, "data");
    const { reg, sessions, tasks } = await bootServices(dataDir);

    const task = await tasks.create({
      projectId: "proj",
      title: "宿主守卫任务",
      targetId: "bot-1",
    });

    // 删除被拒
    await expect(sessions.delete(task.sessionId)).rejects.toMatchObject({
      code: "REFERENCED",
      status: 409,
    });
    // 更换对话对象被拒
    await expect(
      sessions.patch(task.sessionId, { targetId: "bot-2" }),
    ).rejects.toMatchObject({ code: "REFERENCED", status: 409 });

    // 任务终结（discarded）后放行
    await tasks.discard(task.id, "不需要了");
    await sessions.delete(task.sessionId);
    expect(reg.getSession(task.sessionId)).toBeUndefined();
  });
});

describe("M5-1 · v0.7→v0.8 回填迁移", () => {
  it("按 tasks.sessionId 回填 taskHostOf、备份先行、幂等跳过", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-m5qa-mig-"));
    await writeFile(
      join(dataDir, "sessions.json"),
      JSON.stringify([
        { id: "sess-1", projectId: "p", targetType: "bot", targetId: "b", name: "任务宿主" },
        { id: "sess-2", projectId: "p", targetType: "bot", targetId: "b", name: "普通会话" },
      ]),
    );
    await writeFile(
      join(dataDir, "tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [{ id: "task-1", sessionId: "sess-1", status: "running" }],
      }),
    );

    const summary = await migrateV08IfNeeded(dataDir);
    expect(summary).not.toBeNull();
    expect(summary!.backfilledSessions).toBe(1);

    const sessions = JSON.parse(
      await readFile(join(dataDir, "sessions.json"), "utf8"),
    ) as Array<{ id: string; taskHostOf?: string }>;
    expect(sessions.find((s) => s.id === "sess-1")!.taskHostOf).toBe("task-1");
    expect(sessions.find((s) => s.id === "sess-2")!.taskHostOf).toBeUndefined();

    // 备份先行 + 幂等标记 schemaVersion=3
    expect(existsSync(join(dataDir, "backup-v0.7", "sessions.json"))).toBe(true);
    expect(existsSync(join(dataDir, "backup-v0.7", "tasks.json"))).toBe(true);
    const meta = JSON.parse(await readFile(join(dataDir, "meta.json"), "utf8")) as {
      schemaVersion: number;
    };
    expect(meta.schemaVersion).toBe(3);

    // 二次运行：已是 v0.8，幂等返回 null
    const second = await migrateV08IfNeeded(dataDir);
    expect(second).toBeNull();
  });
});
