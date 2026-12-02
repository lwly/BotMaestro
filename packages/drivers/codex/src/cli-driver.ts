import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { formatPromptWithHistory, runCapture } from "@botmaestro/driver-core";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type {
  ApprovalDecision,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";
import { mapCodexRowToRuntime, type CodexJsonlRow } from "./parse-jsonl.js";
import { codexMcpConfigArgs } from "./mcp-args.js";

export interface CodexCliOptions {
  bin?: string;
  extraArgs?: string[];
}

export class CodexCliDriver implements EngineDriver {
  readonly engine = "codex" as const;

  constructor(private readonly opts: CodexCliOptions = {}) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = await runCapture(bin, ["--version"]);
      const installed = version.length > 0;
      let loggedIn: boolean | null = null;
      if (installed) {
        try {
          const doctor = await runCapture(bin, ["doctor"]);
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
    const child = spawn(
      this.bin(),
      [
        "exec",
        "--json",
        ...imageArgs,
        ...codexMcpConfigArgs(ctx.mcpServers),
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

    const rl = createInterface({ input: child.stdout });
    let sawTerminal = false;

    child.on("error", (err) => {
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
      child.on("close", (code) => {
        rl.close();
        if (cancelled) {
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
              messageZh: `Codex 进程退出码 ${code}`,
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
