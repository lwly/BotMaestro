import { appendFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzip, gzip } from "node:zlib";
import { promisify } from "node:util";
import { threadIdToFileStem, type RuntimeEvent } from "@botmaestro/protocol";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** 批量写入：缓冲超过该字节数立即 flush。 */
const FLUSH_BYTES = 64 * 1024;
/** 批量写入：delta 行最长缓冲毫秒数（非 delta 行随到随写并带走缓冲）。 */
const FLUSH_MS = 100;
/** 冷数据压缩：超过该天数无写入且大于该字节数的 transcript  gzip 归档。 */
const COMPRESS_AGE_MS = 7 * 24 * 3600 * 1000;
const COMPRESS_MIN_BYTES = 64 * 1024;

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

/**
 * gz/明文重叠字节数（suffix-prefix 匹配，行对齐）：
 * 压缩流程「rename gz 成功 → unlink 明文前」崩溃后，gz 尾部与明文头部
 * 是同一段内容的字节级拷贝；再次压缩直接拼接会把重复行累积进归档。
 * 重叠必然以明文首行开头、落在行边界——用首行在 prior 中的末次出现
 * 定位候选起点再逐字节验证，避免 O(n·m) 扫描。
 */
export function gzPlainOverlapBytes(prior: string, plain: string): number {
  if (!prior || !plain) return 0;
  const firstEnd = plain.indexOf("\n");
  if (firstEnd < 0) return 0;
  const firstLine = plain.slice(0, firstEnd + 1);
  let searchFrom = prior.length - 1;
  while (searchFrom >= 0) {
    const idx = prior.lastIndexOf(firstLine, searchFrom);
    if (idx < 0) return 0;
    if (idx === 0 || prior[idx - 1] === "\n") {
      const candidate = prior.length - idx;
      if (candidate <= plain.length && prior.slice(idx) === plain.slice(0, candidate)) {
        return candidate;
      }
    }
    searchFrom = idx - 1;
  }
  return 0;
}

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

  /** 批量写入缓冲：threadId → 待落盘行（含各自的 promise 兑现回调）。 */
  private readonly buffers = new Map<
    string,
    {
      lines: { serialized: string; resolve: () => void; reject: (err: Error) => void }[];
      bytes: number;
      timer?: NodeJS.Timeout;
    }
  >();

  /** 索引统计，供测试断言「不再全量扫描」。 */
  readonly turnIndexStats: TurnIndexStats = {
    rebuilds: 0,
    incrementalLines: 0,
    indexHits: 0,
    indexMisses: 0,
  };

  constructor(readonly dataDir: string) {}

  private filePath(threadId: string): string {
    return join(this.dataDir, "threads", `${threadIdToFileStem(threadId)}.ndjson`);
  }

  private gzPath(threadId: string): string {
    return `${this.filePath(threadId)}.gz`;
  }

  /** 读取 gzip 归档内容（不存在返回空串）。 */
  private async readGzRaw(threadId: string): Promise<string> {
    try {
      const buf = await gunzipAsync(await readFile(this.gzPath(threadId)));
      return buf.toString("utf8");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return "";
      throw err;
    }
  }

  /** 是否存在归档（压缩过的冷数据）。 */
  private async hasGz(threadId: string): Promise<boolean> {
    try {
      await stat(this.gzPath(threadId));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 串行化键统一用文件 stem（而非原始 threadId）：写入与压缩都按文件名寻址，
   * 旧式含 `:` 的 threadId 与压缩任务的 stem 因此落进同一条串行队列，
   * append/flush 与 compress 不可能交叠（交叠会把读后追加的行随 unlink 删掉）。
   */
  private enqueue(threadId: string, task: () => Promise<void>): Promise<void> {
    const key = threadIdToFileStem(threadId);
    const prev = queues.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    queues.set(key, next.catch(() => {}));
    return next;
  }

  /**
   * 批量写入（GAP-6）：行先进内存缓冲，promise 仍在落盘后兑现（口径不变）。
   * flush 触发：非 delta 行随到随写（带走全部缓冲）；delta 缓冲满 64KB；
   * 或 100ms 定时兜底。message.delta 是写放大主源（每 token 一行），
   * 批量合并后写次数与数据量解耦；崩溃窗口 ≤100ms 的 delta 尾段，
   * 由 drain() 在优雅关闭时排空。
   */
  append(threadId: string, line: TranscriptLine): Promise<void> {
    const serialized = `${JSON.stringify(line)}\n`;
    const important = line.kind !== "runtime" || line.event.type !== "message.delta";
    return new Promise<void>((resolve, reject) => {
      let buf = this.buffers.get(threadId);
      if (!buf) {
        buf = { lines: [], bytes: 0 };
        this.buffers.set(threadId, buf);
      }
      buf.lines.push({ serialized, resolve, reject });
      buf.bytes += serialized.length;
      if (important || buf.bytes >= FLUSH_BYTES) {
        void this.flush(threadId);
      } else if (!buf.timer) {
        buf.timer = setTimeout(() => void this.flush(threadId), FLUSH_MS);
        buf.timer.unref();
      }
    });
  }

  /**
   * 批量灌入（sync 拉取回放）：先 flush 现有缓冲保序，再一次落盘。
   * 逐行 await append 会每行各等一个 flush 窗口（N×100ms），批量场景必须用此。
   */
  async appendBatch(threadId: string, lines: TranscriptLine[]): Promise<void> {
    if (lines.length === 0) return;
    await this.flush(threadId);
    await this.enqueue(threadId, async () => {
      await mkdir(join(this.dataDir, "threads"), { recursive: true });
      await appendFile(
        this.filePath(threadId),
        lines.map((l) => `${JSON.stringify(l)}\n`).join(""),
        "utf8",
      );
    });
  }

  /** 把该 thread 的缓冲合并为一次 appendFile；多代缓冲经 enqueue 串行保序。 */
  private flush(threadId: string): Promise<void> {
    const buf = this.buffers.get(threadId);
    if (!buf || buf.lines.length === 0) return Promise.resolve();
    this.buffers.delete(threadId);
    if (buf.timer) clearTimeout(buf.timer);
    const batch = buf.lines;
    return this.enqueue(threadId, async () => {
      try {
        await mkdir(join(this.dataDir, "threads"), { recursive: true });
        await appendFile(
          this.filePath(threadId),
          batch.map((l) => l.serialized).join(""),
          "utf8",
        );
        for (const l of batch) l.resolve();
      } catch (err) {
        for (const l of batch) l.reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /** 等该 thread 缓冲落盘（读取前调用，保证读到刚写入的行）。 */
  private flushQuiet(threadId: string): Promise<void> {
    return this.flush(threadId).catch(() => {});
  }

  /**
   * 读取全部行。压缩归档（.ndjson.gz）与现用明文共存时合并读取：
   * 归档内容必然更旧（压缩后才产生新明文），gz 前、明文后即为时间序。
   * 读取前先 flush 本 thread 缓冲，保证写到读的一致性不受批量写入影响。
   */
  async readAll(threadId: string): Promise<TranscriptLine[]> {
    await this.flushQuiet(threadId);
    let raw = "";
    try {
      raw = await readFile(this.filePath(threadId), "utf8");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
    }
    if (!raw && !(await this.hasGz(threadId))) return [];
    const gzRaw = await this.readGzRaw(threadId);
    return parseTranscriptLines(gzRaw + raw);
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
    await this.flushQuiet(threadId);
    const fp = this.filePath(threadId);
    let st: Awaited<ReturnType<typeof stat>>;
    try {
      st = await stat(fp);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        this.turnIndexes.delete(threadId);
        // 冷数据回落：明文不存在但 gzip 归档在——冷 thread 全量解析过滤，
        // 不建行号索引（冷数据查询稀少，索引收益无意义）
        if (await this.hasGz(threadId)) {
          const lines = await this.readAll(threadId);
          return lines
            .filter(
              (line): line is Extract<TranscriptLine, { kind: "runtime" }> =>
                line.kind === "runtime" && line.event.turnId === turnId,
            )
            .map((line) => ({ sseId: line.sseId, event: line.event }));
        }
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
      // 行号索引只覆盖明文：旧会话复活后，压缩进 gz 的旧回合事件
      // 不在索引内——明文未命中时回落扫归档（冷路径，查询稀少）。
      return this.readTurnEventsFromGz(threadId, turnId);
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
    // 跨归档边界的回合（压缩前开始、复活后收尾）：gz 部分是更旧的前缀，前置合并
    const gzPart = await this.readTurnEventsFromGz(threadId, turnId);
    return gzPart.length > 0 ? [...gzPart, ...out] : out;
  }

  /** gz 归档解析缓存：threadId → 按文件签名缓存的解析行（归档不可变，签名变即失效）。 */
  private readonly gzCache = new Map<
    string,
    { sig: string; lines: TranscriptLine[] }
  >();

  private async gzLines(threadId: string): Promise<TranscriptLine[]> {
    let st: Awaited<ReturnType<typeof stat>>;
    try {
      st = await stat(this.gzPath(threadId));
    } catch {
      this.gzCache.delete(threadId);
      return [];
    }
    const sig = `${st.size}:${st.mtimeMs}`;
    const hit = this.gzCache.get(threadId);
    if (hit && hit.sig === sig) return hit.lines;
    const gzRaw = await this.readGzRaw(threadId);
    const lines = gzRaw ? parseTranscriptLines(gzRaw) : [];
    this.gzCache.delete(threadId);
    this.gzCache.set(threadId, { sig, lines });
    while (this.gzCache.size > 8) {
      const oldest = this.gzCache.keys().next().value;
      if (oldest === undefined) break;
      this.gzCache.delete(oldest);
    }
    return lines;
  }

  /** 只扫 gzip 归档中的 turn 事件（明文索引未命中时的冷数据回落）。 */
  private async readTurnEventsFromGz(
    threadId: string,
    turnId: string,
  ): Promise<{ sseId: string; event: RuntimeEvent }[]> {
    const out: { sseId: string; event: RuntimeEvent }[] = [];
    for (const parsed of await this.gzLines(threadId)) {
      if (parsed.kind !== "runtime") continue;
      if (parsed.event.turnId !== turnId) continue;
      out.push({ sseId: parsed.sseId, event: parsed.event });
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
    this.buffers.delete(threadId);
    await this.enqueue(threadId, async () => {
      // 文件删除后行号全部失效，索引一并重置
      this.turnIndexes.delete(threadId);
      for (const fp of [this.filePath(threadId), this.gzPath(threadId)]) {
        try {
          await unlink(fp);
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code !== "ENOENT") throw err;
        }
      }
    });
  }

  /** 优雅关闭：先把全部缓冲 flush 入队，再等各 thread 写队列排空。 */
  async drain(): Promise<void> {
    await Promise.all([...this.buffers.keys()].map((threadId) => this.flush(threadId)));
    await Promise.all([...queues.values()]);
  }

  /**
   * 冷数据压缩（GAP-6 轮转策略）：超龄（默认 7 天未写入）且够大的
   * transcript 压缩为 <stem>.ndjson.gz 并删除明文。
   *
   * 与同步管道无耦合：sync/relay/HTTP 全部经 TranscriptStore 读取，
   * 归档对读取方透明。明文再现（thread 复活）时新旧自然分段：
   * gz 存旧、明文存新，合并读取保序；下次压缩把两段重新合并进单个 gz。
   * 有内存缓冲或刚写入的 thread 跳过（mtime 新，天然不命中）。
   */
  async compressInactiveThreads(
    maxAgeMs = COMPRESS_AGE_MS,
    minBytes = COMPRESS_MIN_BYTES,
    now = Date.now(),
  ): Promise<{ compressed: string[]; bytesSaved: number }> {
    const dir = join(this.dataDir, "threads");
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return { compressed: [], bytesSaved: 0 };
    }
    const compressed: string[] = [];
    let bytesSaved = 0;
    for (const name of names) {
      if (!name.endsWith(".ndjson")) continue;
      const fp = join(dir, name);
      let st: Awaited<ReturnType<typeof stat>>;
      try {
        st = await stat(fp);
      } catch {
        continue;
      }
      if (st.size < minBytes || now - st.mtimeMs < maxAgeMs) continue;
      // 压缩排进该 stem 的写入串行队列：追加/flush 要么整体在压缩前落盘
      // （被并入 gz），要么整体在压缩后写入新明文，不存在「读后追加被 unlink」的窗口。
      const stem = name.slice(0, -".ndjson".length);
      try {
        await this.enqueue(stem, async () => {
          // 进队列后重查：排队期间 thread 可能复活写入，mtime 翻新则放弃本次压缩
          let cur: Awaited<ReturnType<typeof stat>>;
          try {
            cur = await stat(fp);
          } catch {
            return;
          }
          if (cur.size < minBytes || now - cur.mtimeMs < maxAgeMs) return;
          const plain = await readFile(fp, "utf8");
          // 与既有归档合并：归档是更旧的前缀，前旧后新拼接后重新压缩
          const gzfp = `${fp}.gz`;
          let prior = "";
          try {
            prior = (await gunzipAsync(await readFile(gzfp))).toString("utf8");
          } catch (gzErr) {
            if ((gzErr as NodeJS.ErrnoException).code !== "ENOENT") {
              // 归档损坏：改名保留而不是静默丢弃旧历史
              const corruptPath = `${gzfp}.corrupt-${Date.now()}`;
              await rename(gzfp, corruptPath).catch(() => {});
              console.warn(`transcript 归档损坏，已保留为 ${corruptPath}`, gzErr);
            }
          }
          // 崩溃重叠去重：prior 尾部与 plain 头部同段时只保留一份
          const overlap = gzPlainOverlapBytes(prior, plain);
          const merged = prior + plain.slice(overlap);
          const packed = await gzipAsync(Buffer.from(merged, "utf8"));
          const tmp = `${gzfp}.${process.pid}.tmp`;
          await writeFile(tmp, packed);
          await rename(tmp, gzfp);
          await unlink(fp);
          compressed.push(name);
          bytesSaved += cur.size - packed.length;
        });
      } catch (err) {
        console.warn(`transcript 压缩失败（${name}）`, err);
      }
    }
    return { compressed, bytesSaved };
  }
}
