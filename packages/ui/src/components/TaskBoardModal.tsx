import { useEffect, useState } from "react";
import type { BotMeta, Project, Task, TaskSetupState, TeamMeta } from "@botmaestro/protocol";
import {
  computeTaskChange,
  createSchedule,
  createTask,
  deleteSchedule,
  listSchedules,
  listTasks,
  patchSchedule,
  taskAction,
} from "../api.js";
import { useDialogEscape } from "../hooks/useDialogEscape.js";

type Props = {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  bots: BotMeta[];
  teams: TeamMeta[];
};

const COLUMNS: Array<{ key: Task["status"]; label: string }> = [
  { key: "pending", label: "待办" },
  { key: "planning", label: "规划中" },
  { key: "running", label: "执行中" },
  { key: "review", label: "待评审" },
  { key: "done", label: "完成" },
];

const STATUS_LABEL: Record<Task["status"], string> = Object.fromEntries(
  COLUMNS.map((c) => [c.key, c.label]),
) as Record<Task["status"], string>;

/** M5-1 两阶段标记展示文案。 */
const SETUP_STATE_LABEL: Record<TaskSetupState, string> = {
  none: "未准备",
  prepared: "已准备待预检",
  checked: "已预检",
};

/**
 * 任务看板（TECH v0.7 §3）：Task 寄生 Session——点开任务的对话就是会话列表里的一行。
 * 状态流转/依赖校验在 harness（protocol 单点规则），UI 只发起动作。
 * 页面下方是定时任务（TECH §8）：创建时明确提示无人值守沿用会话当前权限模式。
 */
export function TaskBoardModal({ open, onClose, projects, bots, teams }: Props) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  /** 执行对象：`bot:<id>` / `team:<id>`，下拉框单值编码类型与 id。 */
  const [target, setTarget] = useState("");
  const [schedules, setSchedules] = useState<Awaited<ReturnType<typeof listSchedules>>>([]);
  const [schedFormOpen, setSchedFormOpen] = useState(false);
  const [schedSessionId, setSchedSessionId] = useState("");
  const [schedMessage, setSchedMessage] = useState("");
  const [schedTrigger, setSchedTrigger] = useState("");
  const [schedBusy, setSchedBusy] = useState(false);

  const reload = (): void => {
    void listTasks()
      .then(setTasks)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "加载任务失败"));
    void listSchedules()
      .then(setSchedules)
      .catch(() => {});
  };

  useEffect(() => {
    if (open) reload();
  }, [open]);

  useDialogEscape(open, onClose);
  if (!open) return null;

  const run = (taskId: string, action: Parameters<typeof taskAction>[1], okText: string): void => {
    setError(null);
    setMessage(null);
    void taskAction(taskId, action)
      .then((task) => {
        setMessage(
          task.status
            ? `${okText}：${task.title} → ${STATUS_LABEL[task.status] ?? task.status}`
            : okText,
        );
        reload();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "任务操作失败"));
  };

  const submitCreate = (): void => {
    const sep = target.indexOf(":");
    const targetType = target.slice(0, sep) as "bot" | "team";
    const targetId = target.slice(sep + 1);
    if (!projectId || !title.trim() || !targetId) return;
    setError(null);
    void createTask({ projectId, title: title.trim(), detail: detail.trim() || undefined, targetType, targetId })
      .then((task) => {
        setMessage(`已创建任务「${task.title}」（宿主会话 ${task.sessionId}）`);
        setTitle("");
        setDetail("");
        setCreating(false);
        reload();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "创建任务失败"));
  };

  const submitSchedule = (): void => {
    if (!schedSessionId.trim() || !schedMessage.trim() || !schedTrigger.trim() || schedBusy) return;
    const trigger = /^\d+$/.test(schedTrigger.trim())
      ? { everyMinutes: Number(schedTrigger.trim()) }
      : { at: schedTrigger.trim() };
    const valid =
      "everyMinutes" in trigger
        ? typeof trigger.everyMinutes === "number" && trigger.everyMinutes >= 1
        : /^([01]\d|2[0-3]):[0-5]\d$/.test(trigger.at ?? "");
    if (!valid) {
      setError("触发条件须为分钟数（如 30）或每日时刻 HH:MM");
      return;
    }
    setSchedBusy(true);
    setError(null);
    void createSchedule({
      sessionId: schedSessionId.trim(),
      message: schedMessage.trim(),
      trigger,
    })
      .then(() => {
        setMessage("定时任务已创建");
        setSchedMessage("");
        setSchedTrigger("");
        setSchedFormOpen(false);
        reload();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "创建定时任务失败"))
      .finally(() => setSchedBusy(false));
  };

  const cardActions = (task: Task): Array<{ label: string; run: () => void; danger?: boolean }> => {
    switch (task.status) {
      case "pending":
        return [
          // M5-1 两阶段：启动 = setup+check 一步；准备/预检 = 分步执行
          { label: "启动", run: () => run(task.id, { op: "start" }, "已启动") },
          { label: "准备", run: () => run(task.id, { op: "setup" }, "已准备环境") },
          ...(task.setupState === "prepared"
            ? [{ label: "预检启动", run: () => run(task.id, { op: "check" }, "预检通过，已启动") }]
            : []),
          { label: "规划", run: () => run(task.id, { op: "moves", to: "planning" }, "已流转") },
          { label: "放弃", run: () => run(task.id, { op: "discard", reason: "手动放弃" }, "已放弃"), danger: true },
        ];
      case "planning":
        return [
          { label: "启动", run: () => run(task.id, { op: "start" }, "已启动") },
          { label: "准备", run: () => run(task.id, { op: "setup" }, "已准备环境") },
          ...(task.setupState === "prepared"
            ? [{ label: "预检启动", run: () => run(task.id, { op: "check" }, "预检通过，已启动") }]
            : []),
          { label: "放弃", run: () => run(task.id, { op: "discard", reason: "手动放弃" }, "已放弃"), danger: true },
        ];
      case "running":
        return [
          { label: "送评审", run: () => run(task.id, { op: "moves", to: "review" }, "已流转") },
          // M5-1：相对基线的改动统计（commits/diffStat 缓存到 task.change）
          {
            label: "统计改动",
            run: () => {
              setError(null);
              void computeTaskChange(task.id)
                .then(() => reload())
                .catch((err: unknown) => setError(err instanceof Error ? err.message : "计算改动失败"));
            },
          },
        ];
      case "review":
        return [
          { label: "通过", run: () => run(task.id, { op: "review", verdict: "accept" }, "评审通过") },
          { label: "接着改", run: () => run(task.id, { op: "review", verdict: "revise" }, "回到执行") },
          { label: "重做", run: () => run(task.id, { op: "review", verdict: "redo" }, "已新建继承任务"), danger: true },
        ];
      default:
        return [];
    }
  };

  /** M5-1：改动统计摘要（缓存于 task.change）。 */
  const changeSummary = (task: Task): string | null => {
    if (!task.change) return null;
    const { commits, dirtyFiles, diffStat } = task.change;
    const additions = diffStat.reduce((sum, f) => sum + f.additions, 0);
    const deletions = diffStat.reduce((sum, f) => sum + f.deletions, 0);
    const parts = [`${commits} 提交`, `${dirtyFiles} 未提交文件`];
    if (diffStat.length > 0) {
      parts.push(`+${additions} −${deletions}（${diffStat.length} 文件）`);
    }
    return parts.join(" · ");
  };

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel task-board-panel">
        <header className="modal-header">
          <h2>任务看板</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="task-board-body">
          {message && <p className="form-ok">{message}</p>}
          {error && <p className="form-error">{error}</p>}

          <div className="task-board-toolbar">
            <button type="button" className={creating ? "secondary" : undefined} onClick={() => setCreating((v) => !v)}>
              {creating ? "收起表单" : "＋ 新建任务"}
            </button>
          </div>
          {creating && (
            <div className="task-board-form">
              <div className="task-form-row">
                <label className="field">
                  <span className="field-label">项目</span>
                  <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">执行对象</span>
                  <select value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="" disabled>
                      选择 Bot 或小队
                    </option>
                    {bots.length > 0 && (
                      <optgroup label="Bot">
                        {bots.map((b) => (
                          <option key={b.id} value={`bot:${b.id}`}>
                            {b.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {teams.length > 0 && (
                      <optgroup label="小队">
                        {teams.map((t) => (
                          <option key={t.id} value={`team:${t.id}`}>
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
              </div>
              <label className="field">
                <span className="field-label">标题</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="任务标题" />
              </label>
              <label className="field">
                <span className="field-label">详情（可选）</span>
                <textarea value={detail} onChange={(e) => setDetail(e.target.value)} rows={2} />
              </label>
              <div className="modal-actions">
                <button type="button" className="secondary" onClick={() => setCreating(false)}>
                  取消
                </button>
                <button type="button" disabled={!projectId || !title.trim() || !target} onClick={submitCreate}>
                  创建任务
                </button>
              </div>
            </div>
          )}

          <div className="task-board">
            {COLUMNS.map((col) => {
              const colTasks = tasks.filter((t) => t.status === col.key);
              return (
                <section key={col.key} className={`task-col task-col-${col.key}`}>
                  <header className="task-col-head">
                    <span className="task-col-dot" />
                    <span className="task-col-title">{col.label}</span>
                    <span className="task-col-count">{colTasks.length}</span>
                  </header>
                  <div className="task-col-body">
                    {colTasks.length === 0 && <p className="task-col-empty">暂无任务</p>}
                    {colTasks.map((task) => (
                      <article key={task.id} className="task-card">
                        <div className="task-card-title">{task.title}</div>
                        {task.detail && <p className="task-card-detail">{task.detail}</p>}
                        {(task.setupState || task.deps.length > 0 || changeSummary(task)) && (
                          <div className="task-card-meta">
                            {task.setupState && task.setupState !== "none" && (
                              <span className="task-chip">{SETUP_STATE_LABEL[task.setupState]}</span>
                            )}
                            {task.deps.length > 0 && (
                              <span className="task-chip">依赖 {task.deps.length} 项</span>
                            )}
                            {changeSummary(task) && <span className="task-chip task-chip-change">{changeSummary(task)}</span>}
                          </div>
                        )}
                        {cardActions(task).length > 0 && (
                          <div className="task-card-actions">
                            {cardActions(task).map((a) => (
                              <button
                                key={a.label}
                                type="button"
                                className={a.danger ? "danger" : undefined}
                                onClick={a.run}
                              >
                                {a.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          <section className="task-sched">
            <header className="task-sched-head">
              <h3>定时任务</h3>
              <span className="task-sched-count">{schedules.length} 个</span>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className={schedFormOpen ? "secondary" : undefined}
                onClick={() => setSchedFormOpen((v) => !v)}
              >
                {schedFormOpen ? "收起" : "新建定时任务"}
              </button>
            </header>
            <p className="form-hint">
              无人值守按会话当前权限模式执行，创建前请确认该会话的审批/目录权限设置。
            </p>
            {schedules.length === 0 ? (
              !schedFormOpen && <p className="task-col-empty">暂无定时任务</p>
            ) : (
              <div className="task-sched-list">
                {schedules.map((s) => (
                  <div key={s.id} className="task-sched-item">
                    <span className={`status ${s.enabled ? "ok" : ""}`}>{s.enabled ? "启用" : "停用"}</span>
                    <span className="task-sched-desc">
                      {s.target.kind === "session-send"
                        ? `发消息 → ${s.target.sessionId}`
                        : s.target.kind === "task-start"
                          ? `启动任务 ${s.target.taskId}`
                          : `恢复引擎 ${s.target.engine}`}
                      {"everyMinutes" in s.trigger ? ` · 每 ${s.trigger.everyMinutes} 分钟` : ` · 每日 ${s.trigger.at}`}
                    </span>
                    <span style={{ flex: 1 }} />
                    <button
                      type="button"
                      className="task-ghost-btn"
                      onClick={() => void patchSchedule(s.id, !s.enabled).then(reload).catch(() => {})}
                    >
                      {s.enabled ? "停用" : "启用"}
                    </button>
                    <button
                      type="button"
                      className="task-ghost-btn danger"
                      onClick={() => void deleteSchedule(s.id).then(reload).catch(() => {})}
                    >
                      删除
                    </button>
                  </div>
                ))}
              </div>
            )}
            {schedFormOpen && (
              <div className="task-board-form">
                <div className="task-form-row">
                  <label className="field">
                    <span className="field-label">会话 ID</span>
                    <input value={schedSessionId} onChange={(e) => setSchedSessionId(e.target.value)} placeholder="sess-..." />
                  </label>
                  <label className="field">
                    <span className="field-label">触发（分钟数或 HH:MM）</span>
                    <input value={schedTrigger} onChange={(e) => setSchedTrigger(e.target.value)} placeholder="30 或 09:00" />
                  </label>
                </div>
                <label className="field">
                  <span className="field-label">消息</span>
                  <input value={schedMessage} onChange={(e) => setSchedMessage(e.target.value)} placeholder="定时发送的内容" />
                </label>
                <div className="modal-actions">
                  <button type="button" className="secondary" onClick={() => setSchedFormOpen(false)}>
                    取消
                  </button>
                  <button type="button" disabled={schedBusy} onClick={submitSchedule}>
                    {schedBusy ? "创建中…" : "创建定时任务"}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
