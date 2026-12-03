import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  checkDepsDone,
  checkMove,
  checkStart,
  deriveRedoTask,
  TaskMoveError,
  type Task,
  type TaskReview,
  type TaskStatus,
  type TaskWorkspace,
} from "@botmaestro/protocol";
import { AppError } from "../http/middleware/error-handler.js";
import type { SessionService } from "./session-service.js";

interface TasksFile {
  version: 1;
  tasks: Task[];
}

export type TaskCreateInput = {
  projectId: string;
  title: string;
  detail?: string;
  /** 执行 Bot（宿主会话的对话对象） */
  targetId: string;
  deps?: Array<{ taskId: string; branch?: string }>;
};

/**
 * TaskService（TECH v0.7 §3）：Task 寄生于 Session——一个 Task 打开时，
 * 它的对话就是一行普通会话（标题/项目继承 Task），复用 sessions/transcript
 * 管道。状态流转调 protocol 的 checkMove/checkDepsDone/checkStart 单点规则，
 * UI 与 harness 都不重写。
 */
export class TaskService {
  private tasks: Task[] = [];
  private readonly file: string;

  constructor(
    private readonly dataDir: string,
    private readonly sessions: SessionService,
  ) {
    this.file = join(dataDir, "tasks.json");
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.file, "utf8");
      const parsed = JSON.parse(raw) as TasksFile;
      if (parsed.version === 1 && Array.isArray(parsed.tasks)) {
        this.tasks = parsed.tasks;
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
    }
  }

  private async save(): Promise<void> {
    const dir = this.dataDir;
    await mkdir(dir, { recursive: true });
    const body = `${JSON.stringify({ version: 1, tasks: this.tasks } satisfies TasksFile, null, 2)}\n`;
    const tmp = `${this.file}.tmp`;
    try {
      await writeFile(tmp, body, "utf8");
      await rename(tmp, this.file);
    } catch {
      await writeFile(this.file, body, "utf8");
    }
  }

  list(projectId?: string): Task[] {
    return projectId ? this.tasks.filter((t) => t.projectId === projectId) : [...this.tasks];
  }

  get(taskId: string): Task {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new AppError("NOT_FOUND", `任务 ${taskId} 不存在`, 404);
    return task;
  }

  private statusOf = (taskId: string): TaskStatus | undefined =>
    this.tasks.find((t) => t.id === taskId)?.status;

  /** 创建：寄生会话 1:1（会话名即任务标题），依赖记录原样保存。 */
  async create(input: TaskCreateInput): Promise<Task> {
    if (!input.title.trim()) {
      throw new AppError("VALIDATION", "任务标题不能为空", 400);
    }
    // 依赖任务必须存在
    for (const dep of input.deps ?? []) {
      this.get(dep.taskId);
    }
    const session = await this.sessions.create(input.projectId, {
      targetType: "bot",
      targetId: input.targetId,
      name: input.title.trim(),
    });
    const task: Task = {
      id: `task-${randomBytes(6).toString("hex")}`,
      sessionId: session.id,
      projectId: input.projectId,
      title: input.title.trim(),
      ...(input.detail?.trim() ? { detail: input.detail.trim() } : {}),
      status: "pending",
      deps: input.deps ?? [],
    };
    this.tasks.push(task);
    await this.save();
    return task;
  }

  /** 状态流转（单点规则在 protocol checkMove；running 额外复核依赖完成度）。 */
  async move(taskId: string, to: TaskStatus, note?: string): Promise<Task> {
    const task = this.get(taskId);
    const from = task.status;
    checkMove(task, from, to);
    if (to === "running" || to === "planning") {
      checkDepsDone(task.deps, this.statusOf, "running");
    }
    task.status = to;
    if (to === "review") task.review = { verdict: "revise", ...(note ? { note } : {}) };
    if (to === "pending") {
      delete task.plannedAt;
      delete task.startedAt;
    }
    await this.save();
    return task;
  }

  /**
   * 启动：checkStart（pending/planning 且依赖全 done）。
   * repoDir 提供时创建 git worktree（branch 沿用 <prefix>/<taskShortId> 命名，
   * prefix=task）；否则原地执行（inplace）。
   */
  async start(taskId: string, opts?: { repoDir?: string }): Promise<Task> {
    const task = this.get(taskId);
    checkStart(task, this.statusOf);
    task.status = "running";
    task.startedAt = Date.now();
    if (opts?.repoDir) {
      task.workspace = await this.createWorktree(task, opts.repoDir);
    } else {
      task.workspace = { kind: "inplace", dir: opts?.repoDir ?? process.cwd(), branch: "inplace", baseSha: "", repos: [] };
    }
    await this.save();
    return task;
  }

  /** worktree 命名沿用 antumi：<prefix>/<taskShortId>（branch）；目录并列于仓库旁。 */
  private async createWorktree(task: Task, repoDir: string): Promise<TaskWorkspace> {
    const shortId = task.id.replace(/^task-/, "").slice(0, 8);
    const branch = `task/${shortId}`;
    const dir = join(repoDir, "..", `worktrees`, shortId);
    const git = (args: string[], cwd: string): Promise<string> =>
      new Promise((resolve, reject) =>
        execFile("git", args, { cwd }, (err, stdout) =>
          err ? reject(new AppError("CONFLICT", `git ${args[0]} 失败：${String(err)}`, 409)) : resolve(stdout),
        ),
      );
    try {
      const baseSha = (await git(["rev-parse", "HEAD"], repoDir)).trim();
      await mkdir(dir, { recursive: true });
      await git(["worktree", "add", dir, "-b", branch], repoDir);
      return {
        kind: "worktree",
        dir,
        branch,
        baseSha,
        repos: [{ projectId: task.projectId, dir, branch }],
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError("CONFLICT", "worktree 创建失败", 409);
    }
  }

  /** 评审：accept→done；revise→running（接着改）；redo→旧任务 discarded+新建继承任务。 */
  async review(taskId: string, verdict: TaskReview["verdict"], note?: string): Promise<{ task: Task; redoOf?: Task }> {
    const task = this.get(taskId);
    checkMove(task, task.status, "review");
    task.status = "review";
    task.review = { verdict, ...(note ? { note } : {}) };
    await this.save();

    if (verdict === "accept") {
      const done = await this.move(taskId, "done");
      return { task: done };
    }
    if (verdict === "revise") {
      const back = await this.move(taskId, "running");
      return { task: back };
    }
    // redo：旧任务 discarded，新建继承任务（依赖旧任务改动；沿用原执行对象）
    const hostSession = await this.sessions.get(task.sessionId);
    const targetId = hostSession.session.targetId;
    checkMove(task, "review", "discarded");
    task.status = "discarded";
    task.discardReason = note ?? "评审要求重做";
    await this.save();
    const derived = deriveRedoTask(task, task.discardReason, [
      ...task.deps,
      { taskId: task.id, branch: task.workspace?.branch },
    ]);
    const redo = await this.create({
      projectId: derived.projectId,
      title: derived.title,
      detail: derived.detail,
      deps: derived.deps.map((d) => ({ taskId: d.taskId, ...(d.branch ? { branch: d.branch } : {}) })),
      targetId,
    });
    return { task, redoOf: redo };
  }

  /** 放弃：记录原因（discarded 不可达 done，重做走新建继承任务）。 */
  async discard(taskId: string, reason: string): Promise<Task> {
    const task = this.get(taskId);
    checkMove(task, task.status, "discarded");
    task.status = "discarded";
    task.discardReason = reason || task.discardReason;
    await this.save();
    return task;
  }

  /** deps 依赖完成度复核入口（UI 展示用）。 */
  depsReady(taskId: string): boolean {
    const task = this.get(taskId);
    try {
      checkDepsDone(task.deps, this.statusOf, "running");
      return true;
    } catch (err) {
      if (err instanceof TaskMoveError) return false;
      throw err;
    }
  }
}
