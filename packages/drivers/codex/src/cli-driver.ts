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
import { mapCodexRowToRuntime, type CodexJsonlRow } from "./parse-jsonl.js";
import { codexMcpConfigArgs } from "./mcp-args.js";
import { readCodexUsage } from "./usage.js";

export interface CodexCliOptions {
  bin?: string;
  extraArgs?: string[];
}

export class CodexCliDriver implements EngineDriver {
  readonly engine = "codex" as const;
  readonly capabilities = { usageProbe: true, accounts: true, steer: false, interruptSettle: false } as const;
  // 共享清单按 antumi 实测坑位声明：sqlite -wal/-shm 不软链（自有文件 auth.json/config.toml 不在清单内）
  readonly accountDescriptor = {
    envVar: "CODEX_HOME",
    defaultDir: "~/.codex",
    sharedLinks: ["sessions", "history"],
    loginCommand: ["login"],
  } as const;

  constructor(
    private readonly opts: CodexCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = await runCapture(bin, ["--version"], { host: this.host });
      const installed = version.length > 0;
      let loggedIn: boolean | null = null;
      if (installed) {
        try {
          const doctor = await runCapture(bin, ["doctor"], { host: this.host });
          loggedIn = parseCodexDoctorAuth(doctor);
        } catch {
          loggedIn = null;
        }
      }
      return {
        engine: "codex",
        installed,
        version: version.split("\n")[0]?.trim() ?? null,
        loggedIn,
        detail: installed ? "CodexCliDriver" : undefined,
      };
    } catch {
      return {
        engine: "codex",
        installed: false,
        version: null,
        loggedIn: null,
        detail: "未找到 codex 可执行文件",
      };
    }
  }

  /** 读官方用量（capabilities.usageProbe 为真才被调用）；失败返回 null 容错。 */
  async usage(accountEnv?: Record<string, string>) {
    // M2：按账号探测时注入 CODEX_HOME；缺省读本机默认账号（CODEX_HOME env 或 ~/.codex）
    const home = accountEnv?.CODEX_HOME;
    return readCodexUsage(home);
  }

  /**
   * L1 真插话（TECH §7 Codex 优先，turn/steer 带 expectedTurnId）：v0.7 codex CLI
   * 非交互模式无已知插话接口，按红线返回 refused（不降级），引擎协议实测后接通。
   */
  async steer(_turnId: string, _text: string): Promise<"ok" | "refused"> {
    return "refused";
  }

  /** 在账号 env（CODEX_HOME 注入）下执行 codex login。 */
  async loginWith(accountEnv: Record<string, string>, host: ProcessHost) {
    return host.spawn({
      id: `codex:login:${Date.now()}`,
      argv: [this.bin(), "login"],
      cwd: process.cwd(),
      env: { ...process.env, ...accountEnv } as Record<string, string>,
      purpose: "login",
    });
  }

  /** Codex CLI 暂无模型列表子命令（`codex models` 会启动 TUI）。 */
  async listModels(): Promise<ModelCatalog> {
    return {
      engine: "codex",
      supported: false,
      models: null,
      detail: "Codex CLI 未提供模型列表命令，可手动输入模型名（如 gpt-5.1-codex）",
    };
  }

  async startTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
  ): Promise<TurnHandle> {
    const turnId = randomUUID();
    let cancelled = false;
    const imageArgs = (ctx.imagePaths ?? []).flatMap((p) => ["-i", p]);
    const proc = await this.host.spawn({
      id: `codex:turn:${turnId}`,
      owner: ctx.threadId,
      argv: [
        this.bin(),
        "exec",
        "--json",
        ...imageArgs,
        ...codexMcpConfigArgs(ctx.mcpServers),
        ...(this.opts.extraArgs ?? []),
        formatPromptWithHistory(ctx),
      ],
      cwd: ctx.cwd,
      env: process.env as Record<string, string>,
      purpose: "turn",
    });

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
          ? "未找到 codex 可执行文件"
          : `Codex 启动失败：${err instanceof Error ? err.message : String(err)}`,
      });
    });

    rl.on("line", (line) => {
      if (cancelled) return;
      let row: CodexJsonlRow;
      try {
        row = JSON.parse(line) as CodexJsonlRow;
      } catch {
        return;
      }
      for (const ev of mapCodexRowToRuntime(row, {
        threadId: ctx.threadId,
        turnId,
        botId: ctx.botId,
      })) {
        if (ev.type === "turn.started") continue;
        if (ev.type === "turn.completed" || ev.type === "turn.failed") {
          sawTerminal = true;
        }
        sink(ev);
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
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `Codex 进程被信号 ${failure.signal} 终止`
                  : `Codex 进程退出码 ${failure.exitCode}`,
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
    return this.opts.bin ?? process.env.BOTMAESTRO_CODEX_BIN ?? "codex";
  }
}

export function parseCodexDoctorAuth(doctorOutput: string): boolean | null {
  if (/✗\s*auth/i.test(doctorOutput) || /auth env var is missing/i.test(doctorOutput)) {
    return false;
  }
  if (/✓\s*auth/i.test(doctorOutput)) {
    return true;
  }
  return null;
}
