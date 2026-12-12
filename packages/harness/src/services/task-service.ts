import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdir, realpath, rm, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  checkCheckReady,
  checkDepsDone,
  checkMove,
  checkSetup,
  deriveRedoTask,
  emptyTaskChange,
  TaskMoveError,
  type Task,
  type TaskChange,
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
  /** 执行对象类型：Bot 或小队（缺省 bot，兼容旧调用） */
  targetType?: "bot" | "team";
  /** 执行 Bot / 小队 id（宿主会话的对话对象） */
  targetId: string;
  deps?: Array<{ taskId: string; branch?: string }>;
};

/** accept 合并结果（M5-1）：主仓库 merge commit + worktree 清理情况。 */
export type TaskMergeResult = {
  /** 主仓库根目录（合并目标） */
  repoDir: string;
  /** 被合并的任务分支 */
  branch: string;
  /** merge --no-ff 产生的合并提交 */
  mergeCommit: string;
  /** worktree 目录是否已清理 */
  worktreeRemoved: boolean;
};

export type TaskReviewResult = {
  task: Task;
  redoOf?: Task;
  /** 仅 accept 且有 worktree 登记簿时返回 */
  merge?: TaskMergeResult;
};

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function rmIfExists(p: string): Promise<boolean> {
  try {
    await rm(p, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

async function realpathOrNull(p: string): Promise<string | null> {
  try {
    return await realpath(p);
  } catch {
    return null;
  }
}

/** numstat 行 → TaskChange.diffStat（二进制行为 "-\t-\t..."，计 0/0）。 */
function parseNumstat(out: string): TaskChange["diffStat"] {
  return out
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((parts) => parts.length >= 3 && parts[2].trim().length > 0)
    .map((parts) => ({
      path: parts[2].trim(),
      additions: parts[0] === "-" ? 0 : Number(parts[0]) || 0,
      deletions: parts[1] === "-" ? 0 : Number(parts[1]) || 0,
    }));
}

/**
 * TaskService（TECH v0.7 §3 + M5-1 任务化）：Task 寄生于 Session——一个 Task 打开时，
 * 它的对话就是一行普通会话（标题/项目继承 Task），复用 sessions/transcript
 * 管道。状态流转调 protocol 的 checkMove/checkDepsDone 单点规则，UI 与 harness
 * 都不重写。
 *
 * M5-1 执行绑定：
 *   - start 一步拆为 setup()（建 worktree/继承依赖分支/写宿主会话 cwd）→
 *     check()（预检：worktree 存在、baseSha 有效、依赖 done）两步，预检通过才 running；
 *   - computeChange() 相对 baseSha 采集 commits/dirtyFiles/diffStat；
 *   - review accept 将任务分支 merge --no-ff 合回主仓库并清理 worktree；
 *   - revise 时按登记簿重建 worktree。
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
    // M5-1 旧数据回填：sessions.json 无 taskHostOf 标记时按 tasks.sessionId 反查补写
    await this.sessions.backfillTaskHosts(
      this.tasks.map((t) => ({ sessionId: t.sessionId, taskId: t.id })),
    );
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

  /** 按 id 查找（不存在返回 undefined，不抛错——回合钩子等非 HTTP 路径用）。 */
  find(taskId: string): Task | undefined {
    return this.tasks.find((t) => t.id === taskId);
  }

  /** 宿主会话反查任务（M5-1 task-turn 钩子用）。 */
  findBySession(sessionId: string): Task | undefined {
    return this.tasks.find((t) => t.sessionId === sessionId);
  }

  private statusOf = (taskId: string): TaskStatus | undefined =>
    this.tasks.find((t) => t.id === taskId)?.status;

  /**
   * 任务宿主身份校验（M5-1 会话解耦）：会话承载未终结任务（非 done/discarded）
   * 时拒绝删除/更换对话对象。HTTP 语义 409 REFERENCED；终结任务不影响会话删除。
   */
  guardTaskHost(sessionId: string, action: "delete" | "retarget"): void {
    const task = this.findBySession(sessionId);
    if (!task || task.status === "done" || task.status === "discarded") return;
    const label = `会话是任务「${task.title}」（${task.id}，状态 ${task.status}）的宿主`;
    if (action === "delete") {
      throw new AppError("REFERENCED", `${label}，请先完成或放弃该任务后再删除会话`, 409);
    }
    throw new AppError("REFERENCED", `${label}，不可更换对话对象`, 409);
  }

  /** 创建：寄生会话 1:1（会话名即任务标题，携带 taskHostOf 双向标记），依赖记录原样保存。 */
  async create(input: TaskCreateInput): Promise<Task> {
    if (!input.title.trim()) {
      throw new AppError("VALIDATION", "任务标题不能为空", 400);
    }
    // 依赖任务必须存在
    for (const dep of input.deps ?? []) {
      this.get(dep.taskId);
    }
    const taskId = `task-${randomBytes(6).toString("hex")}`;
    const session = await this.sessions.create(input.projectId, {
      targetType: input.targetType ?? "bot",
      targetId: input.targetId,
      name: input.title.trim(),
      taskHostOf: taskId,
    });
    const task: Task = {
      id: taskId,
      sessionId: session.id,
      projectId: input.projectId,
      title: input.title.trim(),
      ...(input.detail?.trim() ? { detail: input.detail.trim() } : {}),
      status: "pending",
      setupState: "none",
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
      // 回退到待办：两阶段标记复位，需重新 setup → check
      task.setupState = "none";
    }
    await this.save();
    return task;
  }

  /**
   * 兼容入口（v0.7 一步式 start）：setup + check 串行。
   * 预检失败时任务停留 prepared（workspace 已就绪），修复后可重新 check。
   */
  async start(taskId: string, opts?: { repoDir?: string }): Promise<Task> {
    await this.setup(taskId, opts);
    return this.check(taskId);
  }

  /**
   * M5-1 两阶段·第一步 setup：建 worktree / 继承依赖分支 / 写宿主会话 cwd。
   * 不改任务状态（仍 pending/planning），仅置 setupState=prepared，等待 check 预检。
   * repoDir 缺省时沿用登记簿的主仓库记录；两者皆无则原地执行（inplace）。
   */
  async setup(taskId: string, opts?: { repoDir?: string }): Promise<Task> {
    const task = this.get(taskId);
    checkSetup(task);
    checkDepsDone(task.deps, this.statusOf, "running");
    const repoDir = opts?.repoDir ?? task.workspace?.mainRepoDir;
    if (repoDir) {
      task.workspace = await this.ensureWorktree(task, repoDir);
    } else if (!task.workspace) {
      task.workspace = { kind: "inplace", dir: process.cwd(), branch: "inplace", baseSha: "", repos: [] };
    }
    task.setupState = "prepared";
    // 回合真正落在 worktree（M5-1）：宿主会话 cwd 同步写为 workspace.dir，
    // 与 turn-context 的注入点双保险（重启后 / 会话直接派发也命中）。
    if (task.workspace.kind === "worktree") {
      await this.sessions.patch(task.sessionId, { cwd: task.workspace.dir });
    }
    await this.save();
    return task;
  }

  /**
   * M5-1 两阶段·第二步 check：预检通过才进入 running。
   * 校验：setupState=prepared、依赖全部 done、worktree 目录存在且仍在主仓库
   * 登记簿中、baseSha 有效。任一失败抛 CONFLICT（任务停留 prepared 可重试）。
   * 通过后置 checked/running，并计算一次基线 TaskChange 缓存。
   */
  async check(taskId: string): Promise<Task> {
    const task = this.get(taskId);
    checkCheckReady(task);
    checkDepsDone(task.deps, this.statusOf, "running");
    const ws = task.workspace;
    if (!ws) {
      throw new AppError("CONFLICT", "任务未 setup（缺 workspace 登记簿）", 409);
    }
    if (ws.kind === "worktree") {
      if (!(await pathExists(ws.dir))) {
        throw new AppError("CONFLICT", `worktree 目录缺失（${ws.dir}），请重新 setup`, 409);
      }
      await this.assertRegisteredWorktree(ws.dir);
      if (!ws.baseSha) {
        throw new AppError("CONFLICT", "workspace 缺少基线记录（baseSha 为空），请重新 setup", 409);
      }
      try {
        await this.git(["rev-parse", "--verify", `${ws.baseSha}^{commit}`], ws.dir);
      } catch {
        throw new AppError(
          "CONFLICT",
          `基线提交 ${ws.baseSha} 已失效（仓库历史被重写），预检拒绝进入 running`,
          409,
        );
      }
    }
    task.setupState = "checked";
    task.status = "running";
    task.startedAt = Date.now();
    task.change = await this.collectChange(task);
    await this.save();
    return task;
  }

  /**
   * TaskChange 计算公开入口（M5-1）：相对 baseSha 采集 commits/diffStat 并缓存到
   * task.change（看板展示用）。
   */
  async computeChange(taskId: string): Promise<TaskChange> {
    const task = this.get(taskId);
    task.change = await this.collectChange(task);
    await this.save();
    return task.change;
  }

  /**
   * 评审：accept→done（worktree 分支 merge --no-ff 合回主仓库并清理）；
   * revise→running（worktree 缺失时按登记簿重建）；redo→旧任务 discarded+新建继承任务。
   */
  async review(taskId: string, verdict: TaskReview["verdict"], note?: string): Promise<TaskReviewResult> {
    const task = this.get(taskId);
    checkMove(task, task.status, "review");
    task.status = "review";
    task.review = { verdict, ...(note ? { note } : {}) };
    await this.save();

    if (verdict === "accept") {
      // 合并先行：冲突/失败抛错时任务停留 review，可人工处理后重试
      const merge = await this.acceptMerge(task);
      const done = await this.move(taskId, "done");
      return { task: done, ...(merge ? { merge } : {}) };
    }
    if (verdict === "revise") {
      // M5-1：revise 重建 worktree（目录缺失时按登记分支重建，保留已完成工作）
      const ws = task.workspace;
      if (ws?.kind === "worktree" && ws.mainRepoDir) {
        task.workspace = await this.ensureWorktree(task, ws.mainRepoDir);
      }
      const back = await this.move(taskId, "running");
      return { task: back };
    }
    // redo：旧任务 discarded，新建继承任务（依赖旧任务改动；沿用原执行对象）
    const hostSession = await this.sessions.get(task.sessionId);
    const { targetType, targetId } = hostSession.session;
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
      targetType,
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

  // ── git / worktree 内部实现（M5-1）────────────────────────────────

  /** 统一 git 命令执行：失败抛 CONFLICT（409），成功返回 stdout 文本。 */
  private git(args: string[], cwd: string): Promise<string> {
    return new Promise((resolveOut, reject) =>
      execFile("git", args, { cwd, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) =>
        err
          ? reject(new AppError("CONFLICT", `git ${args[0]} 失败：${String(stderr || err)}`, 409))
          : resolveOut(stdout),
      ),
    );
  }

  /**
   * worktree 就绪（幂等）：已登记且目录存在直接复用；目录缺失或登记失效时
   * 清理现场后按登记分支重建（revise 语义，保留已完成工作）；首次创建则从
   * 主仓库 HEAD 建分支并继承依赖分支。
   *
   * 现场清理（M5-1 修复：残留登记簿死锁）：
   *   - git 侧登记残留：目录被外部 rm -rf 但 .git/worktrees/<id> 登记仍在，
   *     直接 worktree add 报 "missing but already registered worktree" → 先 prune；
   *   - 目录残留但登记失效：删除残留目录（该路径为本任务专属 worktree 路径，
   *     且已排除「正常登记」情形才走到这里），避免 add 到非空/非登记目录；
   *   - prune 顺序敏感：必须在目录不存在之后执行——目录存在（哪怕空目录）
   *     时 prune 不会清理对应登记。prune 只清「目录缺失」的登记，不误伤其他
   *     正常 worktree。
   */
  private async ensureWorktree(task: Task, repoDir: string): Promise<TaskWorkspace> {
    const shortId = task.id.replace(/^task-/, "").slice(0, 8);
    const existing = task.workspace?.kind === "worktree" ? task.workspace : undefined;
    const branch = existing?.branch ?? `task/${shortId}`;
    const dir = existing?.dir ?? join(repoDir, "..", "worktrees", shortId);

    // 复用条件收紧为「目录存在且仍被 git 登记」：目录在但登记失效时不能复用，
    // 否则 check 预检（登记校验）与 setup 互为死循环（check 提示重新 setup，
    // setup 又原样复用未登记目录）。
    if (existing && (await pathExists(existing.dir)) && (await this.isRegisteredWorktree(existing.dir))) {
      return existing;
    }

    // 清理现场（顺序敏感：先清目录，再 prune 清残留登记）
    if (await pathExists(dir)) {
      await rmIfExists(dir);
    }
    await this.git(["worktree", "prune"], repoDir).catch(() => {});

    await mkdir(dir, { recursive: true });
    const branchExists = await this.git(["rev-parse", "--verify", `refs/heads/${branch}`], repoDir)
      .then(() => true)
      .catch(() => false);

    if (branchExists) {
      // 重建路径：checkout 既有分支（目录被清理 / revise 重建），登记簿元数据不变
      await this.git(["worktree", "add", dir, branch], repoDir);
      return (
        existing ?? {
          kind: "worktree",
          dir,
          branch,
          baseSha: "",
          mainRepoDir: repoDir,
          repos: [{ projectId: task.projectId, dir, branch }],
        }
      );
    }

    const baseSha = (await this.git(["rev-parse", "HEAD"], repoDir)).trim();
    await this.git(["worktree", "add", dir, "-b", branch], repoDir);
    const workspace: TaskWorkspace = {
      kind: "worktree",
      dir,
      branch,
      baseSha,
      mainRepoDir: repoDir,
      repos: [{ projectId: task.projectId, dir, branch }],
    };
    await this.inheritDepBranches(task, workspace);
    return workspace;
  }

  /** 继承依赖分支（M5-1）：deps 中带 branch 且存在于仓库的，--no-ff 合入任务分支。 */
  private async inheritDepBranches(task: Task, ws: TaskWorkspace): Promise<void> {
    for (const dep of task.deps) {
      if (!dep.branch) continue;
      const exists = await this.git(["rev-parse", "--verify", `refs/heads/${dep.branch}`], ws.dir)
        .then(() => true)
        .catch(() => false);
      if (!exists) continue; // inplace 依赖无分支，跳过
      try {
        await this.git(["merge", "--no-ff", dep.branch, "-m", `继承依赖 ${dep.taskId}（${dep.branch}）`], ws.dir);
      } catch {
        // 合并冲突：中止本次合并留干净现场，显式报错交人工处理
        await this.git(["merge", "--abort"], ws.dir).catch(() => {});
        throw new AppError(
          "CONFLICT",
          `依赖分支 ${dep.branch} 合并冲突，请人工处理后重新 setup`,
          409,
        );
      }
    }
  }

  /**
   * 目录是否仍是主仓库登记的 worktree（M5-1）。git 命令失败（目录不是仓库 /
   * 登记已损坏）一律视为未登记，供 ensureWorktree 复用判定与 check 预检共用。
   */
  private async isRegisteredWorktree(dir: string): Promise<boolean> {
    const normalized = await realpathOrNull(dir);
    try {
      const list = await this.git(["worktree", "list", "--porcelain"], dir);
      const listed = list
        .split("\n")
        .filter((line) => line.startsWith("worktree "))
        .map((line) => line.slice("worktree ".length).trim());
      return listed.some((p) => p === dir || (normalized !== null && p === normalized));
    } catch {
      return false;
    }
  }

  /** 预检子项：目录必须仍是主仓库登记的 worktree（防目录被挪用为普通仓库）。 */
  private async assertRegisteredWorktree(dir: string): Promise<void> {
    if (!(await this.isRegisteredWorktree(dir))) {
      throw new AppError("CONFLICT", `目录 ${dir} 不是登记中的 worktree，请重新 setup`, 409);
    }
  }

  /**
   * TaskChange 采集（M5-1）：相对 baseSha 的 rev-list/diff --numstat/status 统计。
   * 非 worktree 或缺基线返回空统计。
   */
  private async collectChange(task: Task): Promise<TaskChange> {
    const ws = task.workspace;
    if (!ws || ws.kind !== "worktree" || !ws.baseSha) return emptyTaskChange();
    const commits = Number(
      (await this.git(["rev-list", "--count", `${ws.baseSha}..HEAD`], ws.dir)).trim() || "0",
    );
    const numstat = await this.git(["diff", "--numstat", ws.baseSha], ws.dir);
    const status = await this.git(["status", "--porcelain"], ws.dir);
    return {
      commits,
      dirtyFiles: status.split("\n").filter((line) => line.trim().length > 0).length,
      diffStat: parseNumstat(numstat),
    };
  }

  /**
   * accept 合并（M5-1）：任务分支 merge --no-ff 合回主仓库当前分支，随后清理
   * worktree 目录与已合并分支，并回落宿主会话 cwd。
   * 合并冲突抛 CONFLICT（任务停留 review，人工处理后重试 accept）。
   * 非 worktree（inplace）任务无合并步骤，返回 undefined。
   */
  private async acceptMerge(task: Task): Promise<TaskMergeResult | undefined> {
    const ws = task.workspace;
    if (!ws || ws.kind !== "worktree" || !ws.baseSha) return undefined;
    const repoDir = ws.mainRepoDir;
    if (!repoDir) {
      throw new AppError("CONFLICT", "workspace 缺少主仓库记录（mainRepoDir），无法合并", 409);
    }
    const shortId = task.id.replace(/^task-/, "").slice(0, 8);
    const message = `Merge task ${shortId}: ${task.title}`;
    let mergeCommit: string;
    try {
      await this.git(["merge", "--no-ff", ws.branch, "-m", message], repoDir);
      mergeCommit = (await this.git(["rev-parse", "HEAD"], repoDir)).trim();
    } catch (err) {
      // 合并冲突：中止本次合并留干净现场，任务停留 review 可重试
      await this.git(["merge", "--abort"], repoDir).catch(() => {});
      throw err;
    }
    let worktreeRemoved = true;
    try {
      await this.git(["worktree", "remove", "--force", ws.dir], repoDir);
    } catch {
      worktreeRemoved = await rmIfExists(ws.dir);
    }
    await this.git(["worktree", "prune"], repoDir).catch(() => {});
    // 分支已合并，安全删除（-d 拒绝未合并分支）
    await this.git(["branch", "-d", ws.branch], repoDir).catch(() => {});
    // worktree 已清理：宿主会话 cwd 回落，避免指向已删除目录
    await this.sessions.patch(task.sessionId, { cwd: null }).catch(() => {});
    return { repoDir, branch: ws.branch, mergeCommit, worktreeRemoved };
  }
}
