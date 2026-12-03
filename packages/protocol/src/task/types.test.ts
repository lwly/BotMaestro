import { describe, expect, it } from "vitest";
import {
  checkCheckReady,
  checkDepsDone,
  checkMove,
  checkSetup,
  checkStart,
  deriveRedoTask,
  emptyTaskChange,
  TaskMoveError,
  type Task,
  type TaskDependency,
  type TaskStatus,
} from "./types.js";

const task = (status: TaskStatus, deps: TaskDependency[] = []): Pick<Task, "status" | "deps"> => ({
  status,
  deps,
});

describe("checkMove", () => {
  it("允许正常流转：pending→planning→running→review→done", () => {
    expect(() => checkMove(task("pending"), "pending", "planning")).not.toThrow();
    expect(() => checkMove(task("planning"), "planning", "running")).not.toThrow();
    expect(() => checkMove(task("running"), "running", "review")).not.toThrow();
    expect(() => checkMove(task("review"), "review", "done")).not.toThrow();
  });

  it("允许回退与废弃：running→pending、review→running、任意→discarded", () => {
    expect(() => checkMove(task("running"), "running", "pending")).not.toThrow();
    expect(() => checkMove(task("review"), "review", "running")).not.toThrow();
    expect(() => checkMove(task("running"), "running", "discarded")).not.toThrow();
    expect(() => checkMove(task("review"), "review", "discarded")).not.toThrow();
  });

  it("discarded 不可达 done", () => {
    expect(() => checkMove(task("discarded"), "discarded", "done")).toThrow(TaskMoveError);
  });

  it("done 是终态，任何迁移都非法", () => {
    for (const to of ["pending", "planning", "running", "review", "discarded"] as const) {
      expect(() => checkMove(task("done"), "done", to)).toThrow(TaskMoveError);
    }
  });

  it("review 不算依赖完成：review 状态的依赖视为未满足", () => {
    expect(() => checkDepsDone([{ taskId: "a" }], () => "review")).toThrow(TaskMoveError);
    expect(() => checkDepsDone([{ taskId: "a" }], () => "done")).not.toThrow();
  });
});

describe("checkStart", () => {
  it("仅 pending/planning 可启动", () => {
    expect(() => checkStart(task("pending"), () => "done")).not.toThrow();
    expect(() => checkStart(task("planning"), () => "done")).not.toThrow();
    expect(() => checkStart(task("running"), () => "done")).toThrow(TaskMoveError);
    expect(() => checkStart(task("done"), () => "done")).toThrow(TaskMoveError);
  });

  it("依赖未全部 done 不可启动", () => {
    expect(() => checkStart(task("pending", [{ taskId: "t1" }]), () => "running")).toThrow(/依赖未全部 done/);
    expect(() => checkStart(task("pending", [{ taskId: "t1" }]), () => "done")).not.toThrow();
  });
});

describe("两阶段入口（M5-1，task-move-rules@v0.8）", () => {
  const withSetupState = (
    status: TaskStatus,
    setupState?: Task["setupState"],
  ): Pick<Task, "status" | "setupState" | "deps"> => ({ status, setupState, deps: [] });

  it("checkSetup：仅 pending/planning 可 setup", () => {
    expect(() => checkSetup(withSetupState("pending"))).not.toThrow();
    expect(() => checkSetup(withSetupState("planning"))).not.toThrow();
    expect(() => checkSetup(withSetupState("running"))).toThrow(TaskMoveError);
    expect(() => checkSetup(withSetupState("review"))).toThrow(TaskMoveError);
    expect(() => checkSetup(withSetupState("done"))).toThrow(TaskMoveError);
  });

  it("checkCheckReady：仅 prepared 可预检进入 running", () => {
    expect(() => checkCheckReady(withSetupState("pending", "prepared"))).not.toThrow();
    expect(() => checkCheckReady(withSetupState("planning", "prepared"))).not.toThrow();
    // 未 setup / 已 checked / 缺省（旧数据）均拒绝
    expect(() => checkCheckReady(withSetupState("pending"))).toThrow(/setupState 须为 prepared/);
    expect(() => checkCheckReady(withSetupState("pending", "none"))).toThrow(TaskMoveError);
    expect(() => checkCheckReady(withSetupState("pending", "checked"))).toThrow(TaskMoveError);
  });

  it("两阶段不改流转表：pending/planning→running 仍合法（兼容一步式 start）", () => {
    expect(() => checkMove(task("pending"), "pending", "running")).not.toThrow();
    expect(() => checkMove(task("planning"), "planning", "running")).not.toThrow();
  });

  it("emptyTaskChange 返回零统计", () => {
    expect(emptyTaskChange()).toEqual({ commits: 0, dirtyFiles: 0, diffStat: [] });
  });
});

describe("deriveRedoTask", () => {
  it("继承 title/detail，依赖旧任务的改挂新任务，旧任务废弃原因随行", () => {
    const derived = deriveRedoTask(
      {
        id: "old",
        sessionId: "s",
        projectId: "p",
        title: "实现导出",
        detail: "带分页",
        status: "review",
        deps: [],
      },
      "评审驳回：分页边界算错",
      [{ taskId: "old" }, { taskId: "other" }],
    );
    expect(derived).toMatchObject({
      projectId: "p",
      title: "实现导出",
      detail: "带分页",
      status: "pending",
      discardReason: "评审驳回：分页边界算错",
    });
    expect(derived.deps).toEqual([{ taskId: "old" }, { taskId: "other" }]);
  });
});
