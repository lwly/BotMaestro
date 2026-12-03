/**
 * 输出环形缓冲（TECH v0.7 §6）：daemon 为每个进程保留最近 maxBytes 输出，
 * 供 harness 重连后 replay 再续流；超出容量从头丢弃。
 */
export type RingChunk = { fd: "stdout" | "stderr"; data: string; seq: number };

export class OutputRing {
  private chunks: RingChunk[] = [];
  private bytes = 0;
  private seqCounter = 0;

  constructor(private readonly maxBytes: number) {}

  push(fd: "stdout" | "stderr", data: string): RingChunk {
    this.seqCounter += 1;
    const chunk: RingChunk = { fd, data, seq: this.seqCounter };
    this.chunks.push(chunk);
    this.bytes += Buffer.byteLength(data);
    while (this.bytes > this.maxBytes && this.chunks.length > 1) {
      const dropped = this.chunks.shift()!;
      this.bytes -= Buffer.byteLength(dropped.data);
    }
    return chunk;
  }

  get lastSeq(): number {
    return this.seqCounter;
  }

  /** 丢弃 seq <= sinceSeq 的块后全部返回（重连回放）。 */
  replay(sinceSeq = 0): RingChunk[] {
    return this.chunks.filter((c) => c.seq > sinceSeq);
  }
}
