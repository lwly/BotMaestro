import { appendFile, mkdir, readFile, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { threadIdToFileStem, type RuntimeEvent } from "@botmaestro/protocol";

export type TranscriptLine =
  | {
      kind: "message";
      role: "user" | "assistant" | "system";
      text: string;
      ts: string;
      messageId?: string;
    }
  | { kind: "runtime"; sseId: string; event: RuntimeEvent };

const queues = new Map<string, Promise<void>>();

/** turn 事件在 NDJSON 中的行号区间（0 起、闭区间）。 */
interface TurnLineRange {
  start: number;
  end: number;
}

interface ThreadTurnIndex {
  /** turnId → 行号区间列表（区间按行号升序，互不重叠）。 */
  turns: Map<string, TurnLineRange[]>;
  /** 已索引的总行数（增量扫描只看此行之后的新增行）。 */
  lineCount: number;
  /** 建索引时的文件字节数（变小 ⇒ 截断/轮转 ⇒ 索引整体失效）。 */
  fileSize: number;
}

/** turn 索引统计（诊断与测试断言用）。 */
export interface TurnIndexStats {
  /** 全量重建次数（首扫或文件截断后）。 */
  rebuilds: number;
  /** 增量扫描过的新增行数。 */
  incrementalLines: number;
  /** 索引命中该 turn 的查询次数。 */
  indexHits: number;
  /** 索引未收录该 turn 的查询次数。 */
  indexMisses: number;
}

/** 索引最多缓存的 thread 数（LRU 淘汰，防长驻进程内存无限增长）。 */
const TURN_INDEX_MAX_THREADS = 32;

/**
 * 事件行内首个 turnId 字段。JSON.stringify 按插入序输出，事件自身
 * threadId/turnId 等骨架字段必然先于 payload 文本，首匹配即归属键。
 */
const TURN_ID_LINE_RE = /"turnId":"([^"]+)"/;

function parseTranscriptLines(raw: string): TranscriptLine[] {
  const out: TranscriptLine[] = [];
  for (const line of raw.split("\n")) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line) as TranscriptLine);
    } catch {
      console.warn("跳过损坏的 transcript 行");
    }
  }
  return out;
}

export class TranscriptStore {
  /** threadId → turn 行号索引（LRU，容量 TURN_INDEX_MAX_THREADS）。 */
  private readonly turnIndexes = new Map<string, ThreadTurnIndex>();

  /** 索引统计，供测试断言「不再全量扫描」。 */
  readonly turnIndexStats: TurnIndexStats = {
    rebuilds: 0,
    incrementalLines: 0,
    indexHits: 0,
    indexMisses: 0,
  };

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
      return parseTranscriptLines(raw);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return [];
      throw err;
    }
  }

  /**
   * 读取指定 turn 的 runtime 事件（M4-2）。
   *
   * 用内存行号索引定位 turn 的行区间，只 JSON.parse 命中行，
   * 替代此前编排器每步全量 readAll 的 O(文件大小) 扫描。
   *
   * 索引策略：
   * - 首次查询对该 thread 全量建索引：逐行正则提取 turnId（不做 JSON.parse）；
   * - 文件追加后只增量扫描已索引行之后的新行；
   * - 文件截断/轮转（stat.size < 已索引 size）或被 clear 时索引整体重置；
   * - thread 维度 LRU，容量 TURN_INDEX_MAX_THREADS。
   */
  async readTurnEvents(
    threadId: string,
    turnId: string,
  ): Promise<{ sseId: string; event: RuntimeEvent }[]> {
    const fp = this.filePath(threadId);
    let st: Awaited<ReturnType<typeof stat>>;
    try {
      st = await stat(fp);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        this.turnIndexes.delete(threadId);
        return [];
      }
      throw err;
    }

    let idx = this.turnIndexes.get(threadId);
    if (idx && st.size < idx.fileSize) {
      // 文件被截断/轮转：历史行号全部失效
      this.turnIndexes.delete(threadId);
      idx = undefined;
    }
    if (!idx) {
      idx = { turns: new Map(), lineCount: 0, fileSize: 0 };
      this.turnIndexes.set(threadId, idx);
      this.turnIndexStats.rebuilds += 1;
    }
    // LRU 刷新
    this.turnIndexes.delete(threadId);
    this.turnIndexes.set(threadId, idx);
    while (this.turnIndexes.size > TURN_INDEX_MAX_THREADS) {
      const oldest = this.turnIndexes.keys().next().value;
      if (oldest === undefined) break;
      this.turnIndexes.delete(oldest);
    }

    // 未覆盖到文件尾部：全量（首扫）或增量（追加）扫描
    const isRebuild = idx.lineCount === 0;
    let lines: string[] | undefined;
    if (isRebuild || st.size > idx.fileSize) {
      lines = (await readFile(fp, "utf8"))
        .split("\n")
        .filter(Boolean);
      for (let i = idx.lineCount; i < lines.length; i++) {
        this.scanIndexLine(idx, i, lines[i]!);
      }
      if (!isRebuild) {
        this.turnIndexStats.incrementalLines += lines.length - idx.lineCount;
      }
      idx.lineCount = lines.length;
      idx.fileSize = st.size;
    }

    const ranges = idx.turns.get(turnId);
    if (!ranges || ranges.length === 0) {
      this.turnIndexStats.indexMisses += 1;
      return [];
    }
    this.turnIndexStats.indexHits += 1;

    if (!lines) {
      lines = (await readFile(fp, "utf8"))
        .split("\n")
        .filter(Boolean);
    }
    const out: { sseId: string; event: RuntimeEvent }[] = [];
    for (const range of ranges) {
      for (let i = range.start; i <= range.end && i < lines.length; i++) {
        let parsed: TranscriptLine;
        try {
          parsed = JSON.parse(lines[i]!) as TranscriptLine;
        } catch {
          continue;
        }
        if (parsed.kind !== "runtime") continue;
        // 行号区间来自廉价正则扫描，归属以解析后的真实 turnId 为准
        if (parsed.event.turnId !== turnId) continue;
        out.push({ sseId: parsed.sseId, event: parsed.event });
      }
    }
    return out;
  }

  private scanIndexLine(idx: ThreadTurnIndex, lineNo: number, line: string): void {
    const match = TURN_ID_LINE_RE.exec(line);
    if (!match) return;
    const turnId = match[1]!;
    let ranges = idx.turns.get(turnId);
    if (!ranges) {
      ranges = [];
      idx.turns.set(turnId, ranges);
    }
    const last = ranges[ranges.length - 1];
    if (last && last.end === lineNo - 1) {
      last.end = lineNo;
    } else {
      ranges.push({ start: lineNo, end: lineNo });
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
      // 文件删除后行号全部失效，索引一并重置
      this.turnIndexes.delete(threadId);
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
