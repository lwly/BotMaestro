import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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
import { mapCodeBuddyRowToRuntime, type CodeBuddyJsonlRow } from "./parse-jsonl.js";
import { prepareCodeBuddyMcpArgs } from "./mcp-args.js";

export interface CodeBuddyCliOptions {
  bin?: string;
  extraArgs?: string[];
}

const UNAVAILABLE_ZH =
  "未找到 CodeBuddy CLI（默认命令 codebuddy）。请安装 CodeBuddy 或设置 BOTMAESTRO_CODEBUDDY_BIN。";

/**
 * 解析 CodeBuddy CLI 的登录凭证并构造子进程环境。
 *
 * 背景：macOS 上 CLI 启动时会优先尝试恢复 WorkBuddy 桌面端共享的加密登录态
 * （`~/Library/Application Support/CodeBuddyExtension/Data/Public/auth/workbuddy-desktop.info`，
 * $wbEncrypted 信封）。在 WorkBuddy 桌面 App 之外运行的进程拿不到解密 key
 * （日志表现为 AtRestEncryption missing-key），只能恢复出"有会话"但无
 * accessToken，随后用该空会话刷新 401 → 整体判定"未登录"，CLI 自己
 * `/login` 写入的明文凭证（`Tencent-Cloud.coding-copilot.info`）反而被忽略。
 *
 * 因此这里读取 CLI 自己登录写入的明文凭证文件，通过
 * `CODEBUDDY_AUTH_TOKEN`（CustomToken 认证存储，最高优先级）显式传给子进程。
 */
function resolveCodeBuddyEnv(): NodeJS.ProcessEnv {
  if (process.env.CODEBUDDY_AUTH_TOKEN) return process.env;
  const token = readCodeBuddyAccessToken();
  if (!token) return process.env;
  return { ...process.env, CODEBUDDY_AUTH_TOKEN: token };
}

function readCodeBuddyAccessToken(): string | null {
  try {
    const authDir = join(
      homedir(),
      "Library",
      "Application Support",
      "CodeBuddyExtension",
      "Data",
      "Public",
      "auth",
    );
    const candidates = readdirSync(authDir)
      .filter((f) => f.endsWith(".info"))
      // 排除 WorkBuddy 桌面端加密共享凭证及其带时间戳的备份
      .filter((f) => !f.startsWith("workbuddy-desktop") && !/\.\d{4}-\d{2}/.test(f))
      .map((f) => ({
        file: join(authDir, f),
        mtime: statSync(join(authDir, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const { file } of candidates) {
      try {
        const data = JSON.parse(readFileSync(file, "utf-8")) as {
          auth?: { accessToken?: unknown };
        };
        const token = data.auth?.accessToken;
        if (typeof token === "string" && token.length > 0) return token;
      } catch {
        // 单个文件损坏时尝试下一个
      }
    }
  } catch {
    // auth 目录不存在等情况：静默跳过
  }
  return null;
}

export class CodeBuddyCliDriver implements EngineDriver {
  readonly engine = "codebuddy" as const;
  readonly capabilities = { usageProbe: false, accounts: true, steer: false, interruptSettle: false } as const;
  readonly accountDescriptor = {
    envVar: "CODEBUDDY_CONFIG_DIR",
    defaultDir: "~/.codebuddy",
    sharedLinks: [],
    loginCommand: ["login"],
  } as const;

  constructor(
    private readonly opts: CodeBuddyCliOptions = {},
    private readonly host: ProcessHost = defaultProcessHost,
  ) {}

  /** 在账号 env（CODEBUDDY_CONFIG_DIR 注入）下执行登录。 */
  async loginWith(accountEnv: Record<string, string>, host: ProcessHost) {
    return host.spawn({
      id: `codebuddy:login:${Date.now()}`,
      argv: [this.bin(), "login"],
      cwd: process.cwd(),
      env: { ...process.env, ...accountEnv } as Record<string, string>,
      purpose: "login",
    });
  }

  async probe(): Promise<ProbeResult> {
    const bin = this.bin();
    try {
      const version = await runCapture(bin, ["-V"], { timeoutMs: 8_000, host: this.host });
      const installed = version.length > 0;
      return {
        engine: "codebuddy",
        installed,
        version: installed ? version.split("\n")[0]?.trim() ?? null : null,
        loggedIn: null,
        detail: installed ? "CodeBuddyCliDriver" : UNAVAILABLE_ZH,
      };
    } catch (err) {
      const detail = isNotFound(err)
        ? UNAVAILABLE_ZH
        : `CodeBuddy 探测失败：${errMessage(err)}`;
      return {
        engine: "codebuddy",
        installed: false,
        version: null,
        loggedIn: null,
        detail,
      };
    }
  }

  async listModels(): Promise<ModelCatalog> {
    const bin = this.bin();
    try {
      const out = await runCapture(bin, ["--help"], { timeoutMs: 15_000, host: this.host });
      const models = parseCodeBuddyModels(out);
      return {
        engine: "codebuddy",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 `codebuddy --help` 的 --model 说明"
            : "无法从 codebuddy 帮助文本解析模型列表",
      };
    } catch (err) {
      return {
        engine: "codebuddy",
        supported: false,
        models: null,
        detail: isNotFound(err)
          ? UNAVAILABLE_ZH
          : `获取 CodeBuddy 模型列表失败：${errMessage(err)}`,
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
      const mcpArgs = await prepareCodeBuddyMcpArgs(ctx);
      proc = await this.host.spawn({
        id: `codebuddy:turn:${turnId}`,
        owner: ctx.threadId,
        argv: [
          bin,
          "-p",
          "--output-format",
          "stream-json",
          "--permission-mode",
          "default",
          ...mcpArgs,
          ...(this.opts.extraArgs ?? []),
          withImageNote(ctx, formatPromptWithHistory(ctx)),
        ],
        cwd: ctx.cwd,
        env: resolveCodeBuddyEnv() as Record<string, string>,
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
      let row: CodeBuddyJsonlRow;
      try {
        row = JSON.parse(line) as CodeBuddyJsonlRow;
      } catch {
        cliOut = `${cliOut}${line}\n`.slice(-4000);
        return;
      }
      for (const ev of mapCodeBuddyRowToRuntime(row, {
        threadId: ctx.threadId,
        turnId,
        botId: ctx.botId,
      })) {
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
            const authFailed = cliAuthFailed(cliOut);
            const failure = cliExitFailure({ code, signal });
            if (authFailed) {
              // 未登录时 codebuddy 退出码为 0：绝不能当成正常完成
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "AUTH_REQUIRED",
                messageZh: "CodeBuddy 未登录，请先在 CLI 中执行 `/login` 后重试",
              });
            } else if (failure) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: failure.code,
                messageZh: failure.kind === "signal"
                  ? `CodeBuddy 进程被信号 ${failure.signal} 终止`
                  : describeCliExit("CodeBuddy ", failure.exitCode, cliOut),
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
    return this.opts.bin ?? process.env.BOTMAESTRO_CODEBUDDY_BIN ?? "codebuddy";
  }
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = isNotFound(err)
    ? UNAVAILABLE_ZH
    : `CodeBuddy 启动失败：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "codebuddy",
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

/** CodeBuddy CLI 无图片输入参数：图片已由 Harness 落盘，提示模型用文件工具查看。 */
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

// eslint-disable-next-line no-control-regex -- 有意匹配控制字符
const ANSI_RE = /\x1b\[[0-9;]*m/g;

/** 从 `codebuddy --help` 的 --model 说明中提取 "Currently supported: (a, b, c)" 列表。 */
export function parseCodeBuddyModels(output: string): string[] {
  const cleaned = output.replace(ANSI_RE, "");
  const match = cleaned.match(/Currently supported:\s*\(([^)]*)\)/);
  if (!match) return [];
  return match[1]
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/\s/.test(s));
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
