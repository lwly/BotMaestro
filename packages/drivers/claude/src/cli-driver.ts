import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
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
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";
import {
  mapClaudeRowToRuntime,
  newMapClaudeStats,
  parseClaudeVersion,
  type ClaudeStreamRow,
} from "./parse.js";
import { prepareClaudeMcpArgs } from "./mcp-args.js";

export type ClaudePermissionMode =
  | "default"
  | "acceptEdits"
  | "plan"
  | "bypassPermissions";

export interface ClaudeCliOptions {
  bin?: string;
  extraArgs?: string[];
  /** 默认 default：非交互下无法应答权限弹窗，敏感操作会被拒绝而非静默放行。 */
  permissionMode?: ClaudePermissionMode;
}

const UNAVAILABLE_ZH =
  "未找到 Claude Code CLI（默认命令 claude）。请安装 Claude Code 或设置 BOTMAESTRO_CLAUDE_BIN。";
const PERMISSION_MODES: readonly ClaudePermissionMode[] = [
  "default",
  "acceptEdits",
  "plan",
  "bypassPermissions",
];

/**
 * Claude Code CLI Driver。
 * `claude -p --output-format stream-json --verbose`：NDJSON 逐行输出
 * assistant 文本与工具调用，result 行收尾；无独立的模型列表命令，
 * listModels 交给 DriverHost 的「未实现」兜底。
 */
export class ClaudeCliDriver implements EngineDriver {
  readonly engine = "claude" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: ClaudeCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = parseClaudeVersion(
        await runCapture(bin, ["--version"], { timeoutMs: 8_000, host: this.host }),
      );
      const installed = Boolean(version);
      return {
        engine: "claude",
        installed,
        version,
        // Claude Code 无非交互的登录状态命令；未知交给 UI 显示「未知」
        loggedIn: null,
        detail: installed ? "ClaudeCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      return {
        engine: "claude",
        installed: false,
        version: null,
        loggedIn: null,
        detail: isNotFound(err) ? UNAVAILABLE_ZH : `Claude Code 探测失败：${errMessage(err)}`,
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
    const stats = newMapClaudeStats();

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
      const mcpArgs = await prepareClaudeMcpArgs(ctx);
      proc = await this.host.spawn({
        id: `claude:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          bin,
          "-p",
          // print 模式下 stream-json 必须带 --verbose，否则 CLI 直接报错退出
          "--output-format",
          "stream-json",
          "--verbose",
          "--permission-mode",
          this.permissionMode(),
          ...(ctx.model && ctx.model !== "auto" ? ["--model", ctx.model] : []),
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
      let row: ClaudeStreamRow;
      try {
        row = JSON.parse(line) as ClaudeStreamRow;
      } catch {
        cliOut = `${cliOut}${line}\n`.slice(-4000);
        return;
      }
      for (const ev of mapClaudeRowToRuntime(row, {
        threadId: ctx.threadId,
        turnId,
      }, stats)) {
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
                messageZh: "Claude Code 未登录，请先在终端执行 `claude /login` 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Claude Code 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("Claude Code ", failure.exitCode, cliOut),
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
    return this.opts.bin ?? resolveClaudeBin();
  }

  private permissionMode(): ClaudePermissionMode {
    const fromEnv = process.env.BOTMAESTRO_CLAUDE_PERMISSION_MODE;
    if (isClaudePermissionMode(fromEnv)) return fromEnv;
    return this.opts.permissionMode ?? "default";
  }
}

/** PATH 优先；macOS 上回落到原生安装器写入的 ~/.local/bin/claude。 */
export function resolveClaudeBin(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const override = env.BOTMAESTRO_CLAUDE_BIN?.trim();
  if (override) return override;
  const home = env.HOME;
  if (
    platform === "darwin" &&
    home &&
    existsSyncExecutable(`${home}/.local/bin/claude`)
  ) {
    return `${home}/.local/bin/claude`;
  }
  return "claude";
}

function existsSyncExecutable(path: string): boolean {
  return existsSync(path);
}

function isClaudePermissionMode(value: string | undefined): value is ClaudePermissionMode {
  return PERMISSION_MODES.includes(value as ClaudePermissionMode);
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err) ? UNAVAILABLE_ZH : `Claude Code 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "claude",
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

/** Claude Code 无图片参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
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

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
