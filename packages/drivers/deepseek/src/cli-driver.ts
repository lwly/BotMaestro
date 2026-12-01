import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { accessSync, constants as fsConstants } from "node:fs";
import { createInterface } from "node:readline";
import { formatPromptWithHistory, runCapture } from "@botmaestro/driver-core";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type {
  ApprovalDecision,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";
import { DEEPSEEK_NO_KEY_ZH } from "./parse-sse.js";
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

/** dsh 可执行文件候选名：macOS/Linux 为 dsh，Windows 补后缀。 */
const DSH_CANDIDATES =
  process.platform === "win32" ? ["dsh.exe", "dsh.cmd", "dsh"] : ["dsh"];

/**
 * 同步探测 dsh 可执行文件（工厂模式选择用，避免 spawn 开销）。
 * 返回可执行文件完整路径；找不到返回 null。
 */
export function resolveDshBin(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.BOTMAESTRO_DEEPSEEK_DSH_BIN?.trim();
  if (override) {
    try {
      accessSync(override, fsConstants.X_OK);
      return override;
    } catch {
      return null;
    }
  }
  const separator = process.platform === "win32" ? ";" : ":";
  const dirs = (env.PATH ?? "").split(separator).filter(Boolean);
  for (const dir of dirs) {
    for (const name of DSH_CANDIDATES) {
      const candidate = `${dir}/${name}`;
      try {
        accessSync(candidate, fsConstants.X_OK);
        return candidate;
      } catch {
        // 当前目录无此候选，继续找
      }
    }
  }
  return null;
}

export type DeepSeekDriverMode = "api" | "cli";

/**
 * 解析 DeepSeek 驱动模式：
 * - BOTMAESTRO_DEEPSEEK_DRIVER=cli|api 显式指定优先；
 * - 未指定时自动探测：本机装有 dsh → cli（优先 CLI），否则回退 api。
 */
export function resolveDeepSeekMode(
  env: NodeJS.ProcessEnv = process.env,
): DeepSeekDriverMode {
  const raw = env.BOTMAESTRO_DEEPSEEK_DRIVER?.trim().toLowerCase();
  if (raw === "cli") return "cli";
  if (raw === "api") return "api";
  return resolveDshBin(env) ? "cli" : "api";
}

/**
 * DeepSeek Harness CLI Driver（dsh，https://github.com/deepseek-ai/deepseek-harness）。
 * `dsh headless --json` 一次性任务模式：子进程 NDJSON 事件流 → RuntimeEvent。
 * 鉴权沿用 harness 注入的 DEEPSEEK_API_KEY（dsh 支持从启动环境读取）。
 * 用 BOTMAESTRO_DEEPSEEK_DRIVER=cli 启用（默认仍为 api 直连模式）。
 */
export class DeepSeekCliDriver implements EngineDriver {
  readonly engine = "deepseek" as const;

  constructor(private readonly opts: DeepSeekCliOptions = {}) {}

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    let version: string | null;
    try {
      version = parseDshVersion(await runCapture(bin, ["-V"]));
    } catch {
      return {
        engine: "deepseek",
        installed: false,
        version: null,
        loggedIn: null,
        detail: "未找到 dsh 可执行文件，请安装 DeepSeek Harness（npm i -g @deepseek-ai/dsh）",
      };
    }
    // CLI 模式没有 dsh 之外的登录态：可用性由 DEEPSEEK_API_KEY 决定
    const hasKey = Boolean(process.env.DEEPSEEK_API_KEY?.trim());
    if (!hasKey) {
      return {
        engine: "deepseek",
        installed: false,
        version,
        loggedIn: null,
        detail: DEEPSEEK_NO_KEY_ZH,
      };
    }
    return {
      engine: "deepseek",
      installed: true,
      version,
      loggedIn: true,
      detail: "DeepSeekCliDriver",
    };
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
    const child = spawn(
      this.bin(),
      ["headless", "--json", "-", ...(this.opts.extraArgs ?? [])],
      {
        cwd: ctx.cwd,
        shell: false,
        env: process.env,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );

    // 任务文本走 stdin（`-` 参数）：避免命令行长度限制与首字符为 - 的歧义
    child.stdin.write(formatPromptWithHistory(ctx));
    child.stdin.end();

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
          ? "未找到 dsh 可执行文件"
          : `DeepSeek Harness 启动失败：${err instanceof Error ? err.message : String(err)}`,
      });
    });
    let sawText = false;
    let stderrTail = "";
    child.stderr.on("data", (chunk: Buffer) => {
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
      child.on("close", (code) => {
        rl.close();
        if (cancelled) {
          resolve();
          return;
        }
        if (!sawTerminal) {
          if (code && code !== 0) {
            const tail = stderrTail.trim().split("\n").pop();
            emit({
              v: 1,
              type: "turn.failed",
              threadId: ctx.threadId,
              turnId,
              code: `EXIT_${code}`,
              messageZh: tail
                ? `DeepSeek Harness 进程退出码 ${code}：${tail}`
                : `DeepSeek Harness 进程退出码 ${code}`,
            });
          } else {
            emit({ v: 1, type: "turn.completed", threadId: ctx.threadId, turnId });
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
    return this.opts.bin ?? process.env.BOTMAESTRO_DEEPSEEK_DSH_BIN ?? "dsh";
  }
}

