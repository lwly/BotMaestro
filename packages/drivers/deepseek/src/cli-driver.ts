import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { cliExitFailure, defaultProcessHost, formatPromptWithHistory, runCapture, type ProcessHost } from "@botmaestro/driver-core";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type {
  ApprovalDecision,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";
import {
  dshReasonFailure,
  dshReasonSucceeded,
  mapDshRowToRuntime,
  parseDshVersion,
  type DshRunEvent,
} from "./parse-dsh.js";

export interface DeepSeekCliOptions {
  bin?: string;
  extraArgs?: string[];
}

const DSH_MISSING_ZH =
  "未找到 dsh 可执行文件，请安装 DeepSeek Harness（npm i -g @deepseek-ai/dsh）";

/**
 * dsh CLI Driver（https://github.com/deepseek-ai/deepseek-harness）。
 * `dsh headless --json`：子进程 NDJSON → RuntimeEvent。
 * 登录和模型由 dsh 自己管，这里不接大模型 API，也不注入密钥。
 */
export class DeepSeekCliDriver implements EngineDriver {
  readonly engine = "deepseek" as const;
  readonly capabilities = { usageProbe: false, accounts: false, steer: false, interruptSettle: false } as const;

  constructor(
    private readonly opts: DeepSeekCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = parseDshVersion(await runCapture(bin, ["-V"], { timeoutMs: 8_000, host: this.host }));
      return {
        engine: "deepseek",
        installed: Boolean(version),
        version,
        loggedIn: null,
        detail: version ? "DeepSeekCliDriver" : DSH_MISSING_ZH,
      };
    } catch {
      return {
        engine: "deepseek",
        installed: false,
        version: null,
        loggedIn: null,
        detail: DSH_MISSING_ZH,
      };
    }
  }

  /** dsh 未提供模型列表子命令；默认模型由 dsh 配置（agent-default-model）决定。 */
  async listModels(): Promise<ModelCatalog> {
    return {
      engine: "deepseek",
      supported: false,
      models: null,
      detail: "DeepSeek Harness 未提供模型列表命令，可在 dsh 配置中设置默认模型",
    };
  }

  async startTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
  ): Promise<TurnHandle> {
    const turnId = randomUUID();
    let cancelled = false;
    const proc = await this.host.spawn({
      id: `deepseek:turn:${turnId}`,
      owner: ctx.threadId,
      argv: [this.bin(), "headless", "--json", "-", ...(this.opts.extraArgs ?? [])],
      cwd: ctx.cwd,
      env: process.env as Record<string, string>,
      stdin: "pipe",
      purpose: "turn",
    });

    // 任务文本走 stdin（`-` 参数）：避免命令行长度限制与首字符为 - 的歧义
    proc.stdin?.write(formatPromptWithHistory(ctx));
    proc.stdin?.end();

    const rl = createInterface({ input: proc.stdout });
    let sawTerminal = false;

    void proc.failure.catch((err) => {
      if (cancelled || sawTerminal) return;
      sawTerminal = true;
      const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
      sink({
        v: 1,
        type: "turn.failed",
        threadId: ctx.threadId,
        turnId,
        code: "ENGINE_UNAVAILABLE",
        messageZh: missing
          ? "未找到 dsh 可执行文件"
          : `DeepSeek Harness 启动失败：${err instanceof Error ? err.message : String(err)}`,
      });
    });
    let sawText = false;
    let stderrTail = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString()}`.slice(-2000);
    });

    const emit = (ev: RuntimeEvent) => {
      if (cancelled) return;
      if (ev.type === "turn.completed" || ev.type === "turn.failed") {
        sawTerminal = true;
      }
      sink(ev);
    };

    rl.on("line", (line) => {
      if (cancelled) return;
      let row: DshRunEvent;
      try {
        row = JSON.parse(line) as DshRunEvent;
      } catch {
        return;
      }
      if (row.type === "text" && row.text) sawText = true;
      for (const ev of mapDshRowToRuntime(row, {
        threadId: ctx.threadId,
        turnId,
        botId: ctx.botId,
      })) {
        if (ev.type === "turn.completed" || ev.type === "turn.failed") {
          // 终态统一在进程收尾时判定，避免 dsh 多事件源重复终态
          continue;
        }
        sink(ev);
      }
      // turn_end 错误即时上抛（不等进程退出，消息更准确）
      if (row.type === "status" && row.phase === "turn_end") {
        if (!dshReasonSucceeded(row.reason)) {
          const { code, messageZh } = dshReasonFailure(row.reason);
          emit({ v: 1, type: "turn.failed", threadId: ctx.threadId, turnId, code, messageZh });
        }
      }
      // final 兜底：全程没有已提交 text 块时，把终态回答一次性补进对话流
      if (row.type === "final" && !sawText && row.text) {
        sawText = true;
        sink({
          v: 1,
          type: "message.delta",
          threadId: ctx.threadId,
          turnId,
          delta: row.text,
        });
      }
    });

    sink({
      v: 1,
      type: "turn.started",
      threadId: ctx.threadId,
      turnId,
      botId: ctx.botId,
      teamId: ctx.teamId,
      role: ctx.role,
    });

    const done = new Promise<void>((resolve) => {
      void proc.exit
        .then(({ code, signal }) => {
          rl.close();
          if (cancelled) {
            resolve();
            return;
          }
          if (!sawTerminal) {
            const failure = cliExitFailure({ code, signal });
            if (failure) {
              const tail = stderrTail.trim().split("\n").pop();
              emit({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `DeepSeek Harness 进程被信号 ${failure.signal} 终止`
                  : tail
                    ? `DeepSeek Harness 进程退出码 ${failure.exitCode}：${tail}`
                    : `DeepSeek Harness 进程退出码 ${failure.exitCode}`,
              });
            } else {
              emit({ v: 1, type: "turn.completed", threadId: ctx.threadId, turnId });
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
    return this.opts.bin ?? process.env.BOTMAESTRO_DEEPSEEK_DSH_BIN ?? "dsh";
  }
}

