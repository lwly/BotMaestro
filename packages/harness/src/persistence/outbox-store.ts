import { mkdir, readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { OutboxEntrySchema, type OutboxEntry } from "@botmaestro/protocol";

/**
 * 发件箱持久化（TECH §6.1 三段式）：`dataDir/outbox/<sessionId>.jsonl` 追加写。
 * 状态机：out（落盘待送达）→ receipt（回执）｜ undelivered（明确未送达，允许同 ref
 * 重试）｜ pending（其它失败，保留待人工处理，不自动重发）。
 */
export class OutboxStore {
  constructor(private readonly dataDir: string) {}

  private pathFor(sessionId: string): string {
    return join(this.dataDir, "outbox", `${sessionId}.jsonl`);
  }

  async append(entry: OutboxEntry): Promise<void> {
    const dir = join(this.dataDir, "outbox");
    await mkdir(dir, { recursive: true });
    await appendFile(this.pathFor(entry.sessionId), `${JSON.stringify(entry)}\n`, "utf8");
  }

  async list(sessionId: string): Promise<OutboxEntry[]> {
    let raw: string;
    try {
      raw = await readFile(this.pathFor(sessionId), "utf8");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return [];
      return [];
    }
    const entries: OutboxEntry[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const parsed = OutboxEntrySchema.safeParse(JSON.parse(line));
      if (parsed.success) entries.push(parsed.data);
    }
    return entries;
  }

  /** 每个 ref 的最终状态（追加式日志折叠成视图）。 */
  async latestByRef(sessionId: string): Promise<OutboxEntry[]> {
    const latest = new Map<string, OutboxEntry>();
    for (const entry of await this.list(sessionId)) {
      latest.set(entry.ref, entry);
    }
    return [...latest.values()].sort((a, b) => a.ts.localeCompare(b.ts));
  }
}
