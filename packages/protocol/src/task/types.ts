import type { EngineId } from "../common.js";

/**
 * 任务模型 DTO（TECH v0.7 §3，只冻结类型不落实现）。
 * 建模决定：Task 寄生于 Session——Task 不是与 Session 平行的实体，
 * 而是 Session 的一种宿主：一个 Task 打开时，它的对话就是一行普通会话，
 * 复用现有 sessions.json / transcript 管道，不建第二棵树。
 */

export type TaskStatus = "pending" | "planning" | "running" | "review" | "done" | "discarded";

/**
 * 两阶段执行标记（M5-1，task-move-rules@v0.8 增量）：
 *   none     = 未准备（缺省，兼容 v0.7 旧数据）
 *   prepared = setup 完成（worktree 就绪），等待 check 预检
 *   checked  = check 预检通过，已进入 running
 */
export type TaskSetupState = "none" | "prepared" | "checked";

export type Task = {
  id: string;
  /** 宿主会话，1:1 */
  sessionId: string;
  projectId: string;
  title: string;
  detail?: string;
  status: TaskStatus;
  /** 两阶段执行标记（M5-1）：阶段语义承载于此，不引入新 TaskStatus。 */
  setupState?: TaskSetupState;
  /** 执行期才有 */
  workspace?: TaskWorkspace;
  plannedAt?: number;
  startedAt?: number;
  review?: TaskReview;
  /** 最近一次 computeChange 的缓存（看板展示 diffStat；check 进入 running 时计算）。 */
  change?: TaskChange;
  /** 依赖任务的改动从其分支继承 */
  deps: TaskDependency[];
  /** 重做时喂给新任务 */
  discardReason?: string;
};

export type TaskDependency = { taskId: string; branch?: string };

export type TaskWorkspace = {
  kind: "worktree" | "inplace";
  /** worktree 绝对路径 */
  dir: string;
  /** 命名沿用 antumi：<prefix>/<taskShortId> */
  branch: string;
  /** 起点，TaskChange 以此为界 */
  baseSha: string;
  /** 主仓库根目录（M5-1 setup 记录：accept 合并/清理与 revise 重建的定位点） */
  mainRepoDir?: string;
  repos: Array<{ projectId: string; dir: string; branch: string; readOnly?: boolean }>;
};

export type TaskChange = {
  commits: number;
  dirtyFiles: number;
  diffStat: Array<{ path: string; additions: number; deletions: number }>;
};

/** TaskChange 计算入口（M5-1）：harness git 采集所需的最小输入（worktree 目录 + 基线）。 */
export type TaskChangeInput = Pick<Task, "workspace">;

/** 空统计（inplace / 缺基线 / 采集失败前的合法缺省）。 */
export function emptyTaskChange(): TaskChange {
  return { commits: 0, dirtyFiles: 0, diffStat: [] };
}

export type TaskReview = {
  /** 接着改→running（worktree 删了重建）；重做→新建继承任务 */
  verdict: "accept" | "revise" | "redo";
  note?: string;
};

/** 小队成员结果回传的稳定引用（v0.8 并发安全的地基）：先持久化再投递。 */
export type DelegationDelivery = {
  callId: string;
  fromBotId: string;
  /** 去重键 */
  ref: string;
  summary: string;
};

/** 定时目标：Task/会话的启动配置同源，v0.7 只定义。 */
export type ScheduledTarget =
  | { kind: "task-start"; taskId: string }
  | { kind: "session-send"; sessionId: string; message: string }
  | { kind: "engine-resume"; engine: EngineId; account?: string };

// ── 状态流转单点规则（TECH v0.7 §3.3）────────────────────────────────
// UI 与 harness 都调用这里，禁止各自重写。初版规则沿用 antumi 语义。
//
// 版本记录（task-move-rules@v0.8，M5-1 评审结论）：流转表维持 v0.7 不变——
// setup/check 两阶段不引入新 TaskStatus，阶段语义由 Task.setupState 承载；
// 唯一增量是下方 checkSetup / checkCheckReady 两个入口校验（UI 与 harness 同步引用）。

const ALLOWED_MOVES: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ["planning", "running", "discarded"],
  planning: ["running", "pending", "discarded"],
  running: ["review", "pending", "discarded"],
  review: ["done", "running", "discarded"],
  done: [],
  discarded: [],
};

export class TaskMoveError extends Error {
  constructor(
    readonly from: TaskStatus,
    readonly to: TaskStatus,
    readonly reason: string,
  ) {
    super(`任务状态不允许从 ${from} 迁移到 ${to}：${reason}`);
    this.name = "TaskMoveError";
  }
}

/**
 * 状态流转单点校验：discarded 不可达 done；迁移须在允许表中。
 * 依赖完成度由调用方查表后经 checkDepsDone 复核（本函数不知道依赖任务状态）。
 * 迁移非法时抛 TaskMoveError。
 */
export function checkMove(
  _task: Pick<Task, "status" | "deps">,
  from: TaskStatus,
  to: TaskStatus,
): void {
  if (from === to) return;
  if (to === "done" && from === "discarded") {
    throw new TaskMoveError(from, to, "discarded 不可达 done（重做走新建继承任务）");
  }
  if (!ALLOWED_MOVES[from].includes(to)) {
    throw new TaskMoveError(from, to, "不在允许的迁移表中");
  }
}

/** 依赖必须全部 done（review 不算）才能进入 to 状态。 */
export function checkDepsDone(
  deps: TaskDependency[],
  statusOf: (taskId: string) => TaskStatus | undefined,
  to: TaskStatus = "running",
): void {
  const unsatisfied = deps.filter((dep) => statusOf(dep.taskId) !== "done");
  if (unsatisfied.length > 0) {
    throw new TaskMoveError("pending", to, `依赖未全部 done：${unsatisfied.map((d) => d.taskId).join(", ")}`);
  }
}

/** 启动校验：任务须处于可启动状态且依赖全部 done。 */
export function checkStart(task: Pick<Task, "status" | "deps">, depsStatus: (taskId: string) => TaskStatus | undefined): void {
  if (task.status !== "pending" && task.status !== "planning") {
    throw new TaskMoveError(task.status, "running", "仅 pending/planning 可启动");
  }
  checkDepsDone(task.deps, depsStatus, "running");
}

// ── 两阶段入口校验（M5-1，task-move-rules@v0.8）──────────────────────

/** setup 入口：仅 pending/planning 可准备环境（建 worktree / 写宿主会话 cwd）。 */
export function checkSetup(task: Pick<Task, "status">): void {
  if (task.status !== "pending" && task.status !== "planning") {
    throw new TaskMoveError(task.status, "running", "仅 pending/planning 可 setup（两阶段第一步）");
  }
}

/** check 入口：仅 setupState=prepared 可预检进入 running（checked 由 harness 服务层维护）。 */
export function checkCheckReady(task: Pick<Task, "status" | "setupState">): void {
  if (task.setupState !== "prepared") {
    throw new TaskMoveError(task.status, "running", "任务未完成 setup（setupState 须为 prepared）");
  }
}

/**
 * 重做规则：旧任务 discarded + 新任务继承 title/detail/deps（依赖旧任务的改挂新任务）。
 * 返回新任务的构造参数，不直接落盘。
 */
export function deriveRedoTask(
  old: Task,
  reason: string,
  depsOfOld: TaskDependency[],
): Pick<Task, "projectId" | "title" | "detail" | "deps" | "discardReason"> & { status: TaskStatus } {
  return {
    projectId: old.projectId,
    title: old.title,
    detail: old.detail,
    deps: depsOfOld,
    discardReason: reason,
    status: "pending",
  };
}
