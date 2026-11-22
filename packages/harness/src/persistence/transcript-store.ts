import { appendFile, mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { threadIdToFileStem, type RuntimeEvent } from "@botmaestro/protocol";

export type TranscriptLine =
  | { kind: "message"; role: "user" | "assistant" | "system"; text: string; ts: string }
  | { kind: "runtime"; sseId: string; event: RuntimeEvent };

const queues = new Map<string, Promise<void>>();

export class TranscriptStore {
  constructor(private readonly dataDir: string) {}

  private filePath(threadId: string): string {
    return join(this.dataDir, "threads", `${threadIdToFileStem(threadId)}.ndjson`);
  }

  private enqueue(threadId: string, task: () => Promise<void>): Promise<void> {
    const prev = queues.get(threadId) ?? Promise.resolve();
    const next = prev.then(task, task);
    queues.set(threadId, next.catch(() => {}));
    return next;
  }

  append(threadId: string, line: TranscriptLine): Promise<void> {
    return this.enqueue(threadId, async () => {
      await mkdir(join(this.dataDir, "threads"), { recursive: true });
      await appendFile(this.filePath(threadId), `${JSON.stringify(line)}\n`, "utf8");
    });
  }

  async readAll(threadId: string): Promise<TranscriptLine[]> {
    try {
      const raw = await readFile(this.filePath(threadId), "utf8");
      return raw
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as TranscriptLine);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return [];
      throw err;
    }
  }

  async readRuntimeSince(threadId: string, sinceSseId: string | undefined): Promise<
    { sseId: string; event: RuntimeEvent }[]
  > {
    const lines = await this.readAll(threadId);
    const since = sinceSseId ? Number.parseInt(sinceSseId, 10) : 0;
    const out: { sseId: string; event: RuntimeEvent }[] = [];
    for (const line of lines) {
      if (line.kind !== "runtime") continue;
      const id = Number.parseInt(line.sseId, 10);
      if (Number.isFinite(id) && id > since) {
        out.push({ sseId: line.sseId, event: line.event });
      }
    }
    return out;
  }

  async clear(threadId: string): Promise<void> {
    await this.enqueue(threadId, async () => {
      try {
        await unlink(this.filePath(threadId));
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") throw err;
      }
    });
  }

  /** 等待各 thread 追加队列排空（优雅关闭）。 */
  async drain(): Promise<void> {
    await Promise.all([...queues.values()]);
  }
}