import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type { ApprovalDecision, ProbeResult, RuntimeEvent } from "@botmaestro/protocol";
import { mapCursorRowToRuntime, type CursorJsonlRow } from "./parse-jsonl.js";

export interface CursorCliOptions {
  bin?: string;
  extraArgs?: string[];
}

const UNAVAILABLE_ZH =
  "未找到 Cursor Agent CLI（默认命令 agent）。请安装 Cursor CLI 或设置 BOTMAESTRO_CURSOR_BIN。";

export class CursorCliDriver implements EngineDriver {
  readonly engine = "cursor" as const;

  constructor(private readonly opts: CursorCliOptions = {}) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = await runCapture(bin, ["--version"], 8_000);
      const installed = version.length > 0;
      return {
        engine: "cursor",
        installed,
        version: installed ? version.split("\n")[0]?.trim() ?? null : null,
        loggedIn: null,
        detail: installed ? "CursorCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      const detail =
        isNotFound(err) || isTimeout(err)
          ? UNAVAILABLE_ZH
          : `Cursor Agent 探测失败：${errMessage(err)}`;
      return {
        engine: "cursor",
        installed: false,
        version: null,
        loggedIn: null,
        detail,
      };
    }
  }

  async startTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
  ): Promise<TurnHandle> {
    const turnId = randomUUID();
    let cancelled = false;
    const bin = this.bin();

    sink({
      v: 1,
      type: "turn.started",
      threadId: ctx.threadId,
      turnId,
      botId: ctx.botId,
      teamId: ctx.teamId,
      role: ctx.role,
    });

    let child;
    try {
      child = spawn(
        bin,
        [
          "-p",
          "--output-format",
          "stream-json",
          "--stream-partial-output",
          ...(this.opts.extraArgs ?? []),
          formatPromptWithHistory(ctx),
        ],
        {
          cwd: ctx.cwd,
          shell: false,
          env: process.env,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    } catch (err) {
      emitUnavailable(sink, ctx, turnId, err);
      return noopHandle(turnId);
    }

    const rl = createInterface({ input: child.stdout });
    let sawTerminal = false;
    let spawnFailed = false;

    child.on("error", (err) => {
      if (cancelled || spawnFailed) return;
      spawnFailed = true;
      emitUnavailable(sink, ctx, turnId, err);
      sawTerminal = true;
    });

    rl.on("line", (line) => {
      if (cancelled || spawnFailed) return;
      let row: CursorJsonlRow;
      try {
        row = JSON.parse(line) as CursorJsonlRow;
      } catch {
        return;
      }
      for (const ev of mapCursorRowToRuntime(row, {
        threadId: ctx.threadId,
        turnId,
        botId: ctx.botId,
      })) {
        if (ev.type === "turn.completed" || ev.type === "turn.failed") {
          sawTerminal = true;
        }
        sink(ev);
      }
    });

    const done = new Promise<void>((resolve) => {
      child.on("close", (code) => {
        rl.close();
        if (cancelled || spawnFailed) {
          resolve();
          return;
        }
        if (!sawTerminal) {
          if (code && code !== 0) {
            sink({
              v: 1,
              type: "turn.failed",
              threadId: ctx.threadId,
              turnId,
              code: `EXIT_${code}`,
              messageZh: `Cursor Agent 进程退出码 ${code}`,
            });
          } else {
            sink({
              v: 1,
              type: "turn.completed",
              threadId: ctx.threadId,
              turnId,
            });
          }
        }
        resolve();
      });
    });

    void done;

    return {
      turnId,
      interrupt: async () => {
        cancelled = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 2000).unref();
        sink({
          v: 1,
          type: "turn.failed",
          threadId: ctx.threadId,
          turnId,
          code: "INTERRUPTED",
          messageZh: "用户已停止生成",
        });
      },
    };
  }

  async interrupt(_turnId: string): Promise<void> {}

  async respondApproval(
    _approvalId: string,
    _decision: ApprovalDecision,
  ): Promise<void> {}

  private bin(): string {
    return this.opts.bin ?? process.env.BOTMAESTRO_CURSOR_BIN ?? "agent";
  }
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err) ? UNAVAILABLE_ZH : `Cursor Agent 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "cursor",
    reason,
    threadId: ctx.threadId,
    turnId,
  });
  sink({
    v: 1,
    type: "turn.failed",
    threadId: ctx.threadId,
    turnId,
    code: "ENGINE_UNAVAILABLE",
    messageZh: reason,
  });
}

function noopHandle(turnId: string): TurnHandle {
  return { turnId, interrupt: async () => {} };
}

function formatPromptWithHistory(ctx: TurnContext): string {
  if (!ctx.history?.length) return ctx.userMessage;
  const lines = ctx.history.map((h) =>
    h.role === "user" ? `User: ${h.content}` : `Assistant: ${h.content}`,
  );
  return `${lines.join("\n")}\n\nUser: ${ctx.userMessage}`;
}

function runCapture(bin: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { shell: false });
    let out = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Object.assign(new Error("probe timeout"), { code: "ETIMEDOUT" }));
    }, timeoutMs);
    child.stdout.on("data", (c: Buffer) => {
      out += c.toString();
    });
    child.stderr.on("data", (c: Buffer) => {
      out += c.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 || out) resolve(out);
      else reject(new Error(`exit ${code}`));
    });
  });
}

function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "ENOENT"
  );
}

function isTimeout(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "ETIMEDOUT"
  );
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
