import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ScheduleRecordSchema, type ScheduleRecord } from "@botmaestro/protocol";
import { AppError } from "../http/middleware/error-handler.js";
import type { ChatService } from "./chat-service.js";
import type { TaskService } from "./task-service.js";

interface SchedulesFile {
  version: 1;
  schedules: ScheduleRecord[];
}

/**
 * 定时调度器（TECH v0.7 §8）：读 dataDir/schedules.json，到点按 ScheduledTarget
 * 构造一次普通发送/任务启动；无人值守运行的会话权限沿用该会话当前模式。
 * 非目标：cron 表达式、Webhook、失败重试队列。engine-resume v0.7 只定义不执行。
 */
export class SchedulerService {
  private schedules: ScheduleRecord[] = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly file: string;
  private running = false;

  constructor(
    private readonly dataDir: string,
    private readonly chat: ChatService,
    private readonly tasks: TaskService,
  ) {
    this.file = join(dataDir, "schedules.json");
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.file, "utf8");
      const parsed = JSON.parse(raw) as SchedulesFile;
      if (parsed.version === 1 && Array.isArray(parsed.schedules)) {
        this.schedules = parsed.schedules
          .map((s) => ScheduleRecordSchema.safeParse(s))
          .filter((r) => r.success)
          .map((r) => r.data as ScheduleRecord);
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
    }
    // 启动时重算 nextRunAt
    for (const schedule of this.schedules) {
      schedule.nextRunAt = this.nextRun(schedule);
    }
    await this.save();
  }

  start(tickMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), tickMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  list(): ScheduleRecord[] {
    return [...this.schedules];
  }

  async create(body: unknown): Promise<ScheduleRecord> {
    const parsed = ScheduleRecordSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("VALIDATION", "定时任务参数无效（target/trigger）", 400);
    }
    const record = parsed.data;
    record.id = `sched-${randomUUID().slice(0, 8)}`;
    record.nextRunAt = this.nextRun(record);
    this.schedules.push(record);
    await this.save();
    return record;
  }

  async setEnabled(id: string, enabled: boolean): Promise<ScheduleRecord> {
    const record = this.require(id);
    record.enabled = enabled;
    record.nextRunAt = this.nextRun(record);
    await this.save();
    return record;
  }

  async remove(id: string): Promise<void> {
    const before = this.schedules.length;
    this.schedules = this.schedules.filter((s) => s.id !== id);
    if (this.schedules.length === before) {
      throw new AppError("NOT_FOUND", `定时任务 ${id} 不存在`, 404);
    }
    await this.save();
  }

  private require(id: string): ScheduleRecord {
    const record = this.schedules.find((s) => s.id === id);
    if (!record) throw new AppError("NOT_FOUND", `定时任务 ${id} 不存在`, 404);
    return record;
  }

  /** 下次触发时间（epoch ms）；触发即时重算。 */
  private nextRun(record: ScheduleRecord): number | undefined {
    if (!record.enabled) return undefined;
    const trigger = record.trigger;
    if ("everyMinutes" in trigger) {
      return Date.now() + trigger.everyMinutes * 60_000;
    }
    const [h, m] = trigger.at.split(":").map(Number) as [number, number];
    const next = new Date();
    next.setHours(h, m, 0, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
    return next.getTime();
  }

  /** 到点执行：构造普通发送/任务启动；失败记录不重试（TECH 非目标）。 */
  async tick(now = Date.now()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const record of this.schedules) {
        if (!record.enabled || record.nextRunAt === undefined) continue;
        if (record.nextRunAt > now) continue;
        record.nextRunAt = this.nextRun(record);
        try {
          await this.fire(record);
          record.lastRunAt = new Date().toISOString();
        } catch (err) {
          console.warn(`定时任务 ${record.id} 触发失败（不重试）`, err);
        }
        await this.save().catch(() => {});
      }
    } finally {
      this.running = false;
    }
  }

  private async fire(record: ScheduleRecord): Promise<void> {
    const target = record.target;
    if (target.kind === "session-send") {
      await this.chat.sendMessage(target.sessionId, { text: target.message });
      return;
    }
    if (target.kind === "task-start") {
      await this.tasks.start(target.taskId);
      return;
    }
    // engine-resume：v0.7 只定义不执行
  }

  private async save(): Promise<void> {
    const dir = this.dataDir;
    await mkdir(dir, { recursive: true });
    const body = `${JSON.stringify({ version: 1, schedules: this.schedules } satisfies SchedulesFile, null, 2)}\n`;
    const tmp = `${this.file}.tmp`;
    try {
      await writeFile(tmp, body, "utf8");
      await rename(tmp, this.file);
    } catch {
      await writeFile(this.file, body, "utf8");
    }
  }
}
