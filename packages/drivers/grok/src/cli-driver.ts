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
  mapGrokRowToRuntime,
  newMapGrokStats,
  parseGrokModels,
  parseGrokVersion,
  type GrokStreamRow,
} from "./parse.js";

export interface GrokCliOptions {
  bin?: string;
  extraArgs?: string[];
}

const UNAVAILABLE_ZH =
  "未找到 Grok CLI（默认命令 grok）。请安装 Grok Build CLI 或设置 BOTMAESTRO_GROK_BIN。";

/**
 * 解析 BOTMAESTRO_GROK_ALLOW_RULES：`all` / `yolo` → --always-approve；
 * 逗号分隔的规则清单 → 逐个 --allow=...；未设置则不加放行参数
 * （非交互下需审批的操作会被 CLI 拒绝，与其它引擎默认权限模式一致）。
 */
export function resolveAllowArgs(value: string | undefined): string[] {
  const text = value?.trim();
  if (!text) return [];
  if (/^(all|yolo)$/i.test(text)) return ["--always-approve"];
  return text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => `--allow=${item}`);
}

/**
 * Grok CLI Driver（Grok Build）。
 * `grok -p "<prompt>" --output-format streaming-json`：NDJSON 事件流，
 * 官方未公开逐行 schema，完成以进程退出兜底。登录走 `grok login` 或
 * XAI_API_KEY；无非交互登录状态命令，probe 的 loggedIn 为「未知」。
 * 模型列表走 `grok models`。Grok 的 MCP 只能写进 config.toml，本驱动不注入。
 */
export class GrokCliDriver implements EngineDriver {
  readonly engine = "grok" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: GrokCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = parseGrokVersion(
        await runCapture(bin, ["--version"], { timeoutMs: 8_000, host: this.host }),
      );
      const installed = Boolean(version);
      return {
        engine: "grok",
        installed,
        version,
        // XAI_API_KEY 可直接用；否则浏览器 OAuth 登录无从探测，交给 UI 显示「未知」
        loggedIn: installed
          ? process.env.XAI_API_KEY?.trim()
            ? true
            : null
          : null,
        detail: installed ? "GrokCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      return {
        engine: "grok",
        installed: false,
        version: null,
        loggedIn: null,
        detail: isNotFound(err) ? UNAVAILABLE_ZH : `Grok 探测失败：${errMessage(err)}`,
      };
    }
  }

  async listModels(): Promise<ModelCatalog> {
    const bin = this.bin();
    try {
      const out = await runCapture(bin, ["models"], { timeoutMs: 20_000, host: this.host });
      const models = parseGrokModels(out);
      return {
        engine: "grok",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 `grok models`"
            : "无法解析 Grok 模型列表输出（需先 grok login）",
      };
    } catch (err) {
      return {
        engine: "grok",
        supported: false,
        models: null,
        detail: isNotFound(err)
          ? UNAVAILABLE_ZH
          : `获取 Grok 模型列表失败：${errMessage(err)}`,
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
    const stats = newMapGrokStats();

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
        id: `grok:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          bin,
          "--output-format",
          "streaming-json",
          ...(ctx.model && ctx.model !== "auto" ? ["--model", ctx.model] : []),
          ...resolveAllowArgs(process.env.BOTMAESTRO_GROK_ALLOW_RULES),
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
      let row: GrokStreamRow;
      try {
        row = JSON.parse(line) as GrokStreamRow;
      } catch {
        cliOut = `${cliOut}${line}\n`.slice(-4000);
        return;
      }
      for (const ev of mapGrokRowToRuntime(row, {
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
            const authFailed = /not (logged in|authenticated)|authentication required|please run grok login/i.test(cliOut);
            if (authFailed) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "AUTH_REQUIRED",
                messageZh:
                  "Grok 未登录，请先在终端执行 `grok login` 或设置 XAI_API_KEY 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Grok 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("Grok ", failure.exitCode, cliOut),
              });
            } else {
              // streaming-json 未给出终态记录但进程正常退出：按完成处理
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
    return this.opts.bin ?? process.env.BOTMAESTRO_GROK_BIN ?? "grok";
  }
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err) ? UNAVAILABLE_ZH : `Grok 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "grok",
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

/** Grok CLI 无图片参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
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
