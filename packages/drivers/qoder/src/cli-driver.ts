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
import {
  mapQoderRowToRuntime,
  newMapQoderStats,
  parseQoderModels,
  parseQoderStatus,
  parseQoderVersion,
  type QoderStreamRow,
} from "./parse.js";
import { prepareQoderMcpArgs } from "./mcp-args.js";

export type QoderPermissionMode =
  | "default"
  | "plan"
  | "auto"
  | "accept_edits"
  | "dont_ask"
  | "bypass_permissions";

export interface QoderCliOptions {
  bin?: string;
  extraArgs?: string[];
  /** 默认 default：非交互下无法应答权限弹窗，敏感操作会被拒绝而非静默放行。 */
  permissionMode?: QoderPermissionMode;
}

const UNAVAILABLE_ZH =
  "未找到 Qoder CLI（默认命令 qoder）。请安装 Qoder CLI 或设置 BOTMAESTRO_QODER_BIN。";
const PERMISSION_MODES: readonly QoderPermissionMode[] = [
  "default",
  "plan",
  "auto",
  "accept_edits",
  "dont_ask",
  "bypass_permissions",
];

/**
 * Qoder CLI Driver。
 * `qoder -p "<prompt>" --output-format stream-json`：NDJSON 事件流，
 * 最终 result 行收尾。登录取 QODER_PERSONAL_ACCESS_TOKEN /
 * QODER_SERVICE_ACCOUNT_KEY 或 `qoder /login`；登录状态走 `qoder status -o json`。
 * 模型列表走 `qoder --list-models`；MCP 走 `--mcp-config` 指向 overlay 文件。
 */
export class QoderCliDriver implements EngineDriver {
  readonly engine = "qoder" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: QoderCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = parseQoderVersion(
        await runCapture(bin, ["--version"], { timeoutMs: 8_000, host: this.host }),
      );
      const installed = Boolean(version);
      return {
        engine: "qoder",
        installed,
        version,
        loggedIn: installed ? await this.probeLoggedIn() : null,
        detail: installed ? "QoderCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      return {
        engine: "qoder",
        installed: false,
        version: null,
        loggedIn: null,
        detail: isNotFound(err) ? UNAVAILABLE_ZH : `Qoder 探测失败：${errMessage(err)}`,
      };
    }
  }

  async listModels(): Promise<ModelCatalog> {
    const bin = this.bin();
    try {
      const out = await runCapture(bin, ["--list-models"], {
        timeoutMs: 20_000,
        host: this.host,
      });
      const models = parseQoderModels(out);
      return {
        engine: "qoder",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 `qoder --list-models`"
            : "无法解析 Qoder 模型列表输出（需先登录）",
      };
    } catch (err) {
      return {
        engine: "qoder",
        supported: false,
        models: null,
        detail: isNotFound(err)
          ? UNAVAILABLE_ZH
          : `获取 Qoder 模型列表失败：${errMessage(err)}`,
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
    const stats = newMapQoderStats();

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
      const mcpArgs = await prepareQoderMcpArgs(ctx);
      proc = await this.host.spawn({
        id: `qoder:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          bin,
          "-p",
          "--output-format",
          "stream-json",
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
      let row: QoderStreamRow;
      try {
        row = JSON.parse(line) as QoderStreamRow;
      } catch {
        cliOut = `${cliOut}${line}\n`.slice(-4000);
        return;
      }
      for (const ev of mapQoderRowToRuntime(row, {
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
            const failure = cliExitFailure({ code, signal });
            if (cliAuthFailed(cliOut)) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "AUTH_REQUIRED",
                messageZh:
                  "Qoder 未登录，请先在终端执行 `qoder /login` 或设置 QODER_PERSONAL_ACCESS_TOKEN 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Qoder 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("Qoder ", failure.exitCode, cliOut),
              });
            } else {
              // stream-json 未给出终态记录但进程正常退出：按完成处理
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

  private async probeLoggedIn(): Promise<boolean | null> {
    if (
      process.env.QODER_PERSONAL_ACCESS_TOKEN?.trim() ||
      process.env.QODER_SERVICE_ACCOUNT_KEY?.trim()
    ) {
      return true;
    }
    try {
      const out = await runCapture(this.bin(), ["status", "-o", "json"], {
        timeoutMs: 8_000,
        host: this.host,
      });
      return parseQoderStatus(out);
    } catch {
      return null;
    }
  }

  private bin(): string {
    return this.opts.bin ?? process.env.BOTMAESTRO_QODER_BIN ?? "qoder";
  }

  private permissionMode(): QoderPermissionMode {
    const fromEnv = process.env.BOTMAESTRO_QODER_PERMISSION_MODE;
    if (isQoderPermissionMode(fromEnv)) return fromEnv;
    return this.opts.permissionMode ?? "default";
  }
}

function isQoderPermissionMode(value: string | undefined): value is QoderPermissionMode {
  return PERMISSION_MODES.includes(value as QoderPermissionMode);
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err) ? UNAVAILABLE_ZH : `Qoder 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "qoder",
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

/** Qoder CLI 无图片参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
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
