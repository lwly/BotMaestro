import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import {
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
  mapGeminiRowToRuntime,
  newMapGeminiStats,
  parseGeminiModels,
  parseGeminiVersion,
  type GeminiStreamRow,
} from "./parse.js";

export type GeminiApprovalMode = "default" | "auto_edit" | "yolo" | "plan";

export interface GeminiCliOptions {
  bin?: string;
  extraArgs?: string[];
  /** 默认 default：非交互下无法应答权限弹窗，敏感操作会被拒绝而非静默放行。 */
  approvalMode?: GeminiApprovalMode;
}

const UNAVAILABLE_ZH =
  "未找到 Gemini CLI（默认命令 gemini）。请安装 @google/gemini-cli 或设置 BOTMAESTRO_GEMINI_BIN。";
const APPROVAL_MODES: readonly GeminiApprovalMode[] = ["default", "auto_edit", "yolo", "plan"];

/**
 * Gemini CLI Driver。
 * `gemini -p "<prompt>" --output-format stream-json`：NDJSON 事件流
 * （init / message / tool_use / tool_result / error，终态 result）。
 * 登录走交互式 Google OAuth 或 GEMINI_API_KEY；无非交互登录状态命令，
 * probe 只在 GEMINI_API_KEY 已设置时报告已登录。模型列表走 `--list-models`。
 * Gemini 的 MCP 只能写进 settings.json，本驱动不注入。
 */
export class GeminiCliDriver implements EngineDriver {
  readonly engine = "gemini" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: GeminiCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = parseGeminiVersion(
        await runCapture(bin, ["--version"], { timeoutMs: 8_000, host: this.host }),
      );
      const installed = Boolean(version);
      return {
        engine: "gemini",
        installed,
        version,
        // GEMINI_API_KEY 可直接用；否则 Google OAuth 登录无从探测，交给 UI 显示「未知」
        loggedIn: installed
          ? process.env.GEMINI_API_KEY?.trim()
            ? true
            : null
          : null,
        detail: installed ? "GeminiCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      return {
        engine: "gemini",
        installed: false,
        version: null,
        loggedIn: null,
        detail: isNotFound(err) ? UNAVAILABLE_ZH : `Gemini 探测失败：${errMessage(err)}`,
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
      const models = parseGeminiModels(out);
      return {
        engine: "gemini",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 `gemini --list-models`"
            : "无法解析 Gemini 模型列表输出（需先登录或设置 GEMINI_API_KEY）",
      };
    } catch (err) {
      return {
        engine: "gemini",
        supported: false,
        models: null,
        detail: isNotFound(err)
          ? UNAVAILABLE_ZH
          : `获取 Gemini 模型列表失败：${errMessage(err)}`,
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
    const stats = newMapGeminiStats();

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
      proc = await this.host.spawn({
        id: `gemini:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          bin,
          "--output-format",
          "stream-json",
          "--approval-mode",
          this.approvalMode(),
          ...(ctx.model && ctx.model !== "auto" ? ["--model", ctx.model] : []),
          ...(this.opts.extraArgs ?? []),
          "-p",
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
      let row: GeminiStreamRow;
      try {
        row = JSON.parse(line) as GeminiStreamRow;
      } catch {
        cliOut = `${cliOut}${line}\n`.slice(-4000);
        return;
      }
      for (const ev of mapGeminiRowToRuntime(row, {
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
            const authFailed = /not (logged in|authenticated)|authentication required|no credentials|please (log ?in|run gemini)/i.test(cliOut);
            if (authFailed) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "AUTH_REQUIRED",
                messageZh:
                  "Gemini CLI 未登录，请先在终端执行 `gemini` 完成登录或设置 GEMINI_API_KEY 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Gemini CLI 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("Gemini CLI ", failure.exitCode, cliOut),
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

  private bin(): string {
    return this.opts.bin ?? process.env.BOTMAESTRO_GEMINI_BIN ?? "gemini";
  }

  private approvalMode(): GeminiApprovalMode {
    const fromEnv = process.env.BOTMAESTRO_GEMINI_APPROVAL_MODE;
    if (isGeminiApprovalMode(fromEnv)) return fromEnv;
    return this.opts.approvalMode ?? "default";
  }
}

function isGeminiApprovalMode(value: string | undefined): value is GeminiApprovalMode {
  return APPROVAL_MODES.includes(value as GeminiApprovalMode);
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err) ? UNAVAILABLE_ZH : `Gemini CLI 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "gemini",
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

/** Gemini CLI 无图片参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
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
