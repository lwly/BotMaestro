import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import {
  cliAuthFailed,
  cliExitFailure,
  defaultProcessHost,
  describeCliExit,
  formatPromptWithHistory,
  runCapture,
  type ProcessHost,
} from "@botmaestro/driver-core";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type {
  ApprovalDecision,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";
import { mapCursorRowToRuntime, type CursorJsonlRow } from "./parse-jsonl.js";
import { prepareCursorMcpArgs } from "./mcp-args.js";

export interface CursorCliOptions {
  bin?: string;
  extraArgs?: string[];
}

const UNAVAILABLE_ZH =
  "未找到 Cursor Agent CLI（默认命令 agent）。请安装 Cursor CLI 或设置 BOTMAESTRO_CURSOR_BIN。";

export class CursorCliDriver implements EngineDriver {
  readonly engine = "cursor" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: CursorCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = await runCapture(bin, ["--version"], { timeoutMs: 8_000, host: this.host });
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

  async listModels(): Promise<ModelCatalog> {
    const bin = this.bin();
    try {
      const out = await runCapture(bin, ["models"], { timeoutMs: 15_000, host: this.host });
      if (/authentication required|not logged in|please (run|use) .*(login|api-key)/i.test(out)) {
        return {
          engine: "cursor",
          supported: false,
          models: null,
          detail: "Cursor 未登录，无法获取模型列表（请先 `agent login`）",
        };
      }
      const models = parseCursorModels(out);
      return {
        engine: "cursor",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 `agent models`"
            : "无法解析 Cursor 模型列表输出",
      };
    } catch (err) {
      return {
        engine: "cursor",
        supported: false,
        models: null,
        detail: isNotFound(err)
          ? UNAVAILABLE_ZH
          : /auth/i.test(errMessage(err))
            ? "Cursor 未登录，无法获取模型列表（请先 `agent login`）"
            : `获取 Cursor 模型列表失败：${errMessage(err)}`,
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

    let proc;
    try {
      const mcpArgs = await prepareCursorMcpArgs(ctx);
      proc = await this.host.spawn({
        id: `cursor:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          bin,
          "-p",
          // 非交互模式无法回应 Workspace Trust 弹窗（会以
          // "Workspace Trust Required" 退出码 1 失败），显式信任工作目录。
          "--trust",
          "--output-format",
          "stream-json",
          "--stream-partial-output",
          ...mcpArgs,
          ...(this.opts.extraArgs ?? []),
          withImageNote(ctx, formatPromptWithHistory(ctx)),
        ],
        cwd: ctx.cwd,
        env: process.env as Record<string, string>,
        purpose: "turn",
      });
    } catch (err) {
      emitUnavailable(sink, ctx, turnId, err);
      return noopHandle(turnId);
    }

    const rl = createInterface({ input: proc.stdout });
    let sawTerminal = false;
    let spawnFailed = false;
    // CLI 未产出 JSON 就失败时（如未登录），非 JSON 的 stdout 行与 stderr 是唯一线索。
    let cliOut = "";

    void proc.failure.catch((err) => {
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
        cliOut = `${cliOut}${line}\n`.slice(-4000);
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
    proc.stderr.on("data", (c: Buffer) => {
      cliOut = `${cliOut}${c.toString()}`.slice(-4000);
    });

    const done = new Promise<void>((resolve) => {
      void proc.exit
        .then(({ code, signal }) => {
          rl.close();
          if (cancelled || spawnFailed) {
            resolve();
            return;
          }
          if (!sawTerminal) {
            const authFailed = cliAuthFailed(cliOut);
            const failure = cliExitFailure({ code, signal });
            if (authFailed) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "AUTH_REQUIRED",
                messageZh: "Cursor 未登录，请先在终端执行 `agent login` 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Cursor Agent 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("Cursor Agent ", failure.exitCode, cliOut),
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
        })
        .catch(() => {});
    });

    void done;

    return {
      turnId,
      interrupt: async () => {
        cancelled = true;
        void proc.kill("SIGTERM");
        setTimeout(() => void proc.kill("SIGKILL"), 2000).unref();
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

/** Cursor CLI 无图片参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
function withImageNote(ctx: TurnContext, prompt: string): string {
  if (!ctx.imagePaths?.length) return prompt;
  const list = ctx.imagePaths.join("、");
  return `${prompt}\n\n[用户附加了 ${ctx.imagePaths.length} 张图片，已保存到：${list}。请先用文件读取工具查看这些图片，再回答。]`;
}

function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "ENOENT"
  );
}

// eslint-disable-next-line no-control-regex -- 有意匹配控制字符
const ANSI_RE = /\x1b\[[0-9;]*m/g;

/** 解析 `agent models` 输出：形如 `auto - Auto (current, default)`，也兼容多空格表格列。 */
export function parseCursorModels(output: string): string[] {
  const ids = new Set<string>();
  for (const rawLine of output.replace(ANSI_RE, "").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    // 跳过表头 / 说明 / 用法 / 错误行
    if (/^(models?\s+available|model\s+id|usage|options|available\s+models|error|login|run\b)/i.test(line)) continue;
    if (line.includes("--")) continue; // CLI 选项行
    // 主格式：`<model-id> - <描述>`
    const dashed = /^([A-Za-z][A-Za-z0-9._-]*)\s+-\s+\S/.exec(line);
    const id = dashed
      ? dashed[1]
      : (line.split(/\s{2,}|\t/)[0]?.trim() ?? "");
    if (!id || /\s/.test(id)) continue;
    // 模型 ID 形态：字母数字 + ._-，可带 [参数] 后缀
    if (!/^[A-Za-z][A-Za-z0-9._-]*(\[.*\])?$/.test(id)) continue;
    ids.add(id);
  }
  return [...ids];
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
