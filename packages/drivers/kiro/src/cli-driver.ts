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
  mapKiroRowToRuntime,
  newMapKiroStats,
  parseKiroModels,
  parseKiroVersion,
  parseKiroWhoami,
  type KiroStreamRow,
} from "./parse.js";

export interface KiroCliOptions {
  bin?: string;
  extraArgs?: string[];
}

const UNAVAILABLE_ZH =
  "未找到 Kiro CLI（默认命令 kiro-cli）。请安装 Kiro CLI（3.0+）或设置 BOTMAESTRO_KIRO_BIN。";

/**
 * 解析 BOTMAESTRO_KIRO_TRUST_TOOLS：`all` → --trust-all-tools；
 * 逗号分隔的工具清单 → --trust-tools=...；未设置则不加信任参数
 * （非交互下需审批的工具调用会被 CLI 自动拒绝，与其它引擎默认权限模式一致）。
 */
export function resolveTrustArgs(trust: string | undefined): string[] {
  const value = trust?.trim();
  if (!value) return [];
  if (/^all$/i.test(value)) return ["--trust-all-tools"];
  return [`--trust-tools=${value}`];
}

/**
 * Kiro CLI Driver。
 * `kiro-cli chat --v3 --no-interactive --output-format stream-json`：
 * ACP 事件流（runStarted / sessionUpdate / runFinished / runError）。
 * 登录取本机已存登录或 KIRO_API_KEY；模型列表走 `chat --list-models --format json`。
 * Kiro 的 MCP 只能写进全局/工作区 mcp.json，本驱动不注入 MCP。
 */
export class KiroCliDriver implements EngineDriver {
  readonly engine = "kiro" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: KiroCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = parseKiroVersion(
        await runCapture(bin, ["--version"], { timeoutMs: 8_000, host: this.host }),
      );
      const installed = Boolean(version);
      return {
        engine: "kiro",
        installed,
        version,
        loggedIn: installed ? await this.probeLoggedIn() : null,
        detail: installed ? "KiroCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      return {
        engine: "kiro",
        installed: false,
        version: null,
        loggedIn: null,
        detail: isNotFound(err) ? UNAVAILABLE_ZH : `Kiro 探测失败：${errMessage(err)}`,
      };
    }
  }

  async listModels(): Promise<ModelCatalog> {
    const bin = this.bin();
    try {
      const out = await runCapture(
        bin,
        ["chat", "--list-models", "--format", "json"],
        { timeoutMs: 20_000, host: this.host },
      );
      const models = parseKiroModels(out);
      return {
        engine: "kiro",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 `kiro-cli chat --list-models --format json`"
            : "无法解析 Kiro 模型列表输出（需先 kiro-cli login）",
      };
    } catch (err) {
      return {
        engine: "kiro",
        supported: false,
        models: null,
        detail: isNotFound(err)
          ? UNAVAILABLE_ZH
          : `获取 Kiro 模型列表失败：${errMessage(err)}`,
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
    const stats = newMapKiroStats();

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
        id: `kiro:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          bin,
          "chat",
          "--v3",
          "--no-interactive",
          "--output-format",
          "stream-json",
          ...(ctx.model && ctx.model !== "auto" ? ["--model", ctx.model] : []),
          ...resolveTrustArgs(process.env.BOTMAESTRO_KIRO_TRUST_TOOLS),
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
    // CLI 未产出 JSON 就失败时，非 JSON 的 stdout 行与 stderr 是唯一线索。
    let cliOut = "";

    void proc.failure.catch((err) => {
      if (cancelled || spawnFailed) return;
      spawnFailed = true;
      emitUnavailable(sink, ctx, turnId, err);
      sawTerminal = true;
    });

    rl.on("line", (line) => {
      if (cancelled || spawnFailed) return;
      let row: KiroStreamRow;
      try {
        row = JSON.parse(line) as KiroStreamRow;
      } catch {
        cliOut = `${cliOut}${line}\n`.slice(-4000);
        return;
      }
      for (const ev of mapKiroRowToRuntime(row, {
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
            const authFailed = /not logged in/i.test(cliOut);
            const failure = cliExitFailure({ code, signal });
            if (authFailed) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "AUTH_REQUIRED",
                messageZh: "Kiro 未登录，请先在终端执行 `kiro-cli login` 或设置 KIRO_API_KEY 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Kiro 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("Kiro ", failure.exitCode, cliOut),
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
    try {
      const out = await runCapture(this.bin(), ["whoami", "--format", "json"], {
        timeoutMs: 8_000,
        host: this.host,
      });
      return parseKiroWhoami(out);
    } catch {
      return null;
    }
  }

  private bin(): string {
    return this.opts.bin ?? process.env.BOTMAESTRO_KIRO_BIN ?? "kiro-cli";
  }
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err) ? UNAVAILABLE_ZH : `Kiro 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "kiro",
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

/** Kiro CLI 无图片参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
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
