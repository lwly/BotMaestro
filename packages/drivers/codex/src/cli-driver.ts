import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type { ApprovalDecision, ProbeResult, RuntimeEvent } from "@botmaestro/protocol";
import { mapCodexRowToRuntime, type CodexJsonlRow } from "./parse-jsonl.js";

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

  async startTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
  ): Promise<TurnHandle> {
    const turnId = randomUUID();
    let cancelled = false;
    const child = spawn(
      this.bin(),
      ["exec", "--json", ...(this.opts.extraArgs ?? []), formatPromptWithHistory(ctx)],
      {
        cwd: ctx.cwd,
        shell: false,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const rl = createInterface({ input: child.stdout });
    let sawTerminal = false;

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

function formatPromptWithHistory(ctx: TurnContext): string {
  if (!ctx.history?.length) return ctx.userMessage;
  const lines = ctx.history.map((h) =>
    h.role === "user" ? `User: ${h.content}` : `Assistant: ${h.content}`,
  );
  return `${lines.join("\n")}\n\nUser: ${ctx.userMessage}`;
}

function runCapture(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { shell: false });
    let out = "";
    child.stdout.on("data", (c: Buffer) => {
      out += c.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 || out) resolve(out);
      else reject(new Error(`exit ${code}`));
    });
  });
}