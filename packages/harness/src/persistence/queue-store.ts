import { mkdir, readFile, appendFile, open, rename } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * 排队消息持久化（M4-1 R7 持久化补全）：`dataDir/queue.jsonl` 追加式 op 日志。
 *
 * 设计口径：
 * - 用户消息受理入队即落 `add`（含 queueId / sessionId / messageId / 可重建载荷），
 *   harness 重启后按 enqueuedAt 顺序恢复重排队；
 * - 终态转移（启动成功 / 启动失败 / 取消）落 `del`；
 * - 恢复完成后 compact 全量重写（tmp+rename 原子），崩溃于恢复中途时
 *   旧日志完整保留，下次启动重放不丢消息（重复 add 按 queueId 去重）。
 *
 * 载荷不存 base64 图片：saveUploads 在受理时已落盘，恢复只需 imagePaths
 * （driver 侧只消费 imagePaths，见 cursor/codex/codebuddy cli-driver）。
 */
export const PersistedQueuedMessageSchema = z.object({
  queueId: z.string().min(1),
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  text: z.string(),
  imagePaths: z.array(z.string()).optional(),
  skillIds: z.array(z.string()).optional(),
  mcpServerIds: z.array(z.string()).optional(),
  enqueuedAt: z.string().min(1),
});
export type PersistedQueuedMessage = z.infer<typeof PersistedQueuedMessageSchema>;

const QueueOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), entry: PersistedQueuedMessageSchema }),
  z.object({ op: z.literal("del"), queueId: z.string().min(1) }),
]);

export class QueueStore {
  private readonly path: string;
  /** 同路径追加串行化，避免并发 appendFile 交叠。 */
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly dataDir: string) {
    this.path = join(dataDir, "queue.jsonl");
  }

  /** 重放 op 日志：add 按 queueId 去重（保留首次位置），del 移除；按 enqueuedAt 升序返回。 */
  async load(): Promise<PersistedQueuedMessage[]> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch {
      return [];
    }
    const entries = new Map<string, PersistedQueuedMessage>();
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = QueueOpSchema.safeParse(JSON.parse(line));
        if (!parsed.success) continue;
        if (parsed.data.op === "add") {
          if (!entries.has(parsed.data.entry.queueId)) {
            entries.set(parsed.data.entry.queueId, parsed.data.entry);
          }
        } else {
          entries.delete(parsed.data.queueId);
        }
      } catch {
        /* 单行损坏跳过，不阻断其它记录 */
      }
    }
    return [...entries.values()].sort((a, b) => a.enqueuedAt.localeCompare(b.enqueuedAt));
  }

  async add(entry: PersistedQueuedMessage): Promise<void> {
    await this.append({ op: "add", entry });
  }

  async remove(queueId: string): Promise<void> {
    await this.append({ op: "del", queueId });
  }

  /**
   * 恢复完成后的压实重写：只保留仍存活的记录（原子 tmp+rename）。
   * 必须排进 this.chain——压实在启动后异步执行时 HTTP 已在受理，
   * 不串行化的话 writeFile/rename 窗口内追加到旧文件的 add/del 会被覆盖丢失。
   */
  async compact(entries: PersistedQueuedMessage[]): Promise<void> {
    const body = entries
      .map((entry) => `${JSON.stringify({ op: "add", entry })}\n`)
      .join("");
    const next = this.chain.then(async () => {
      await mkdir(this.dataDir, { recursive: true });
      const tmp = `${this.path}.tmp`;
      // 写后 fsync 再 rename：崩溃时不致留下半截压实文件顶替完整旧日志
      const fh = await open(tmp, "w");
      try {
        await fh.writeFile(body, "utf8");
        await fh.sync();
      } finally {
        await fh.close();
      }
      await rename(tmp, this.path);
    });
    this.chain = next.catch(() => {});
    await next;
  }

  private async append(record: z.infer<typeof QueueOpSchema>): Promise<void> {
    const line = `${JSON.stringify(record)}\n`;
    const next = this.chain.then(async () => {
      await mkdir(this.dataDir, { recursive: true });
      await appendFile(this.path, line, "utf8");
    });
    this.chain = next.catch(() => {});
    await next;
  }
}
