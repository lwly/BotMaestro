import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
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
  normalizeDevinPrintOutput,
  parseDevinAuthStatus,
  parseDevinModelsJson,
  parseDevinVersion,
} from "./parse.js";

export type DevinPermissionMode =
  | "normal"
  | "accept-edits"
  | "smart"
  | "dangerous"
  | "autonomous";

export interface DevinCliOptions {
  bin?: string;
  extraArgs?: string[];
  /** 默认 smart：自动处理安全命令，高风险操作仍不会静默放行。 */
  permissionMode?: DevinPermissionMode;
}

const UNAVAILABLE_ZH =
  "未找到 Devin CLI（默认命令 devin）。请安装 Devin CLI、安装 Devin Desktop 或设置 BOTMAESTRO_DEVIN_BIN。";
const MACOS_DESKTOP_BIN =
  "/Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin";
const PERMISSION_MODES: readonly DevinPermissionMode[] = [
  "normal",
  "accept-edits",
  "smart",
  "dangerous",
  "autonomous",
];

/**
 * Devin CLI Driver。
 * `devin --print` 是官方非交互模式，只保证输出最终回答文本（无 stream-json）；
 * 因此本驱动不提供工具步骤流，进程结束后把最终回答作为一段 message.delta 提交。
 */
export class DevinCliDriver implements EngineDriver {
  readonly engine = "devin" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: DevinCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = parseDevinVersion(
        await runCapture(bin, ["--version"], { timeoutMs: 8_000, host: this.host }),
      );
      const installed = Boolean(version);
      let loggedIn: boolean | null = null;
      if (installed) {
        try {
          loggedIn = parseDevinAuthStatus(
            await runCapture(bin, ["auth", "status"], { timeoutMs: 8_000, host: this.host }),
          );
        } catch {
          loggedIn = null;
        }
      }
      return {
        engine: "devin",
        installed,
        version,
        loggedIn,
        detail: installed ? "DevinCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      return {
        engine: "devin",
        installed: false,
        version: null,
        loggedIn: null,
        detail: isNotFound(err) ? UNAVAILABLE_ZH : `Devin 探测失败：${errMessage(err)}`,
      };
    }
  }

  async listModels(): Promise<ModelCatalog> {
    const bin = this.bin();
    try {
      const out = await runCapture(bin, ["models", "list", "--format", "json"], {
        timeoutMs: 15_000,
        host: this.host,
      });
      if (devinAuthFailed(out)) {
        return {
          engine: "devin",
          supported: false,
          models: null,
          detail: "Devin 未登录，无法获取模型列表（请先 `devin auth login`）",
        };
      }
      const models = parseDevinModelsJson(out);
      return {
        engine: "devin",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 `devin models list --format json`"
            : "无法解析 Devin 模型列表输出",
      };
    } catch (err) {
      return {
        engine: "devin",
        supported: false,
        models: null,
        detail: isNotFound(err)
          ? UNAVAILABLE_ZH
          : `获取 Devin 模型列表失败：${errMessage(err)}`,
      };
    }
  }

  async startTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
  ): Promise<TurnHandle> {
    const turnId = randomUUID();
    let cancelled = false;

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
        id: `devin:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          this.bin(),
          // in-process： interrupt 能真正终止本轮 agent，避免 daemon 里遗留后台任务
          "--process-model",
          "in-process",
          // BotMaestro 的 cwd 本来就是用户选定的项目目录；非交互模式无法回答 trust 弹窗
          "--respect-workspace-trust",
          "false",
          "--permission-mode",
          this.permissionMode(),
          ...(ctx.model && ctx.model !== "auto" ? ["--model", ctx.model] : []),
          ...(this.opts.extraArgs ?? []),
          "--print",
          "--",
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

    let sawTerminal = false;
    let spawnFailed = false;
    let stdout = "";
    let stderrTail = "";

    proc.stdout.on("data", (chunk: Buffer) => {
      stdout = `${stdout}${chunk.toString()}`.slice(-200_000);
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString()}`.slice(-4000);
    });

    void proc.failure.catch((err) => {
      if (cancelled || spawnFailed) return;
      spawnFailed = true;
      sawTerminal = true;
      emitUnavailable(sink, ctx, turnId, err);
    });

    const done = new Promise<void>((resolve) => {
      void proc.exit
        .then(({ code, signal }) => {
          if (cancelled || spawnFailed) {
            resolve();
            return;
          }
          if (!sawTerminal) {
            const combined = `${stdout}\n${stderrTail}`;
            const failure = cliExitFailure({ code, signal });
            if (devinAuthFailed(combined)) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "AUTH_REQUIRED",
                messageZh: "Devin 未登录，请先在终端执行 `devin auth login` 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Devin 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("Devin ", failure.exitCode, combined),
              });
            } else {
              const text = normalizeDevinPrintOutput(stdout);
              if (text) {
                sink({
                  v: 1,
                  type: "message.delta",
                  threadId: ctx.threadId,
                  turnId,
                  delta: text,
                });
              }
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
    return this.opts.bin ?? resolveDevinBin();
  }

  private permissionMode(): DevinPermissionMode {
    const fromEnv = process.env.BOTMAESTRO_DEVIN_PERMISSION_MODE;
    if (isDevinPermissionMode(fromEnv)) return fromEnv;
    return this.opts.permissionMode ?? "smart";
  }
}

/** PATH 优先；macOS 上未安装 shell 命令时回落到 Devin Desktop 内置 CLI。 */
export function resolveDevinBin(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const override = env.BOTMAESTRO_DEVIN_BIN?.trim();
  if (override) return override;
  for (const dir of env.PATH?.split(delimiter) ?? []) {
    if (!dir) continue;
    if (existsSync(join(dir, "devin"))) return "devin";
  }
  if (platform === "darwin" && existsSync(MACOS_DESKTOP_BIN)) {
    return MACOS_DESKTOP_BIN;
  }
  return "devin";
}

function devinAuthFailed(output: string): boolean {
  return cliAuthFailed(output) || /login canceled|devin auth login/i.test(output);
}

function isDevinPermissionMode(value: string | undefined): value is DevinPermissionMode {
  return PERMISSION_MODES.includes(value as DevinPermissionMode);
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err) ? UNAVAILABLE_ZH : `Devin 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "devin",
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

/** Devin CLI 无图片参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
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
