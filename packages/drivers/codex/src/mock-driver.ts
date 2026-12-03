import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type {
  AgentUsage,
  ApprovalDecision,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";

const __dir = dirname(fileURLToPath(import.meta.url));

/** M0/M1：不 spawn CLI，按 fixture 回放 JSONL 并映射为 RuntimeEvent。 */
export class CodexMockDriver implements EngineDriver {
  readonly engine = "codex" as const;
  /** 模拟真实 codex：能力声明与 CodexCliDriver 保持一致，方便 UI 在 mock 模式下联调。 */
  readonly capabilities = { usageProbe: true, accounts: true, steer: true, interruptSettle: false } as const;
  readonly accountDescriptor = {
    envVar: "CODEX_HOME",
    defaultDir: "~/.codex",
    sharedLinks: ["sessions", "history"],
    loginCommand: ["login"],
  } as const;
  private readonly approvalGates = new Map<
    string,
    { resolve: (d: ApprovalDecision) => void }
  >();

  async probe(): Promise<ProbeResult> {
    return {
      engine: "codex",
      installed: true,
      version: "mock",
      loggedIn: true,
      detail: "CodexMockDriver（fixture）",
    };
  }

  async listModels(): Promise<ModelCatalog> {
    return {
      engine: "codex",
      supported: true,
      models: ["gpt-5-codex", "gpt-5.1-codex", "gpt-5.1-codex-mini", "o4-mini"],
      detail: "CodexMockDriver 演示列表",
    };
  }

  /** L1 真插话演示（capabilities.steer 对齐真 CLI 声明）。 */
  async steer(turnId: string, _text: string): Promise<"ok" | "refused"> {
    // mock 回合即回即答，视为接受插话；真 CLI 的 turn/steer 待实测（TECH §7）
    void turnId;
    return "ok";
  }

  /** 演示用量：固定 42% / 12% 双窗口（UI 联调用）。 */
  async usage(): Promise<AgentUsage> {
    const now = Date.now();
    return {
      engine: "codex",
      windows: [
        {
          kind: "five-hour",
          usedPercent: 42,
          windowStartsAt: now - 2 * 3600_000,
          resetsAt: now + 3 * 3600_000,
        },
        {
          kind: "weekly",
          usedPercent: 12,
          windowStartsAt: now - 2 * 86_400_000,
          resetsAt: now + 5 * 86_400_000,
        },
      ],
      fetchedAt: now,
    };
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

    const fixturePath = join(__dir, "..", "fixtures", "demo-turn.jsonl");
    const raw = await readFile(fixturePath, "utf8");

    const run = async () => {
      if (
        ctx.role === "member" &&
        (ctx.userMessage.includes("模拟失败") || ctx.userMessage.includes("fail_member"))
      ) {
        sink({
          v: 1,
          type: "turn.failed",
          threadId: ctx.threadId,
          turnId,
          code: "MEMBER_MOCK_FAIL",
          messageZh: "Mock 成员任务失败",
        });
        return;
      }

      const needsApproval =
        ctx.userMessage.includes("审批") || ctx.userMessage.includes("approval");
      const needsPathApproval =
        ctx.userMessage.includes("目录审批") || ctx.userMessage.includes("allow_dir");
      let approvalDone = false;

      for (const line of raw.split("\n")) {
        if (cancelled) break;
        const trimmed = line.trim();
        if (!trimmed) continue;
        const row = JSON.parse(trimmed) as { type?: string; delta?: string };
        if (row.type === "message.delta" && row.delta) {
          sink({
            v: 1,
            type: "message.delta",
            threadId: ctx.threadId,
            turnId,
            delta: row.delta,
            memberBotId: ctx.role === "member" ? ctx.botId : undefined,
          });
          await sleep(30);

          if ((needsApproval || needsPathApproval) && !approvalDone && !cancelled) {
            approvalDone = true;
            const approvalId = randomUUID();
            sink({
              v: 1,
              type: "approval.required",
              threadId: ctx.threadId,
              turnId,
              approvalId,
              kind: needsPathApproval ? "path" : "command",
              payload: needsPathApproval
                ? { path: ctx.cwd, cwd: ctx.cwd }
                : { cmd: "pnpm test", cwd: ctx.cwd },
            });
            sink({
              v: 1,
              type: "tool.invoked",
              threadId: ctx.threadId,
              turnId,
              toolName: "Bash",
              summary: "pnpm test",
            });

            const decision = await waitApproval(this.approvalGates, approvalId);
            if (decision === "deny" || cancelled) {
              sink({
                v: 1,
                type: "turn.failed",
                threadId: ctx.threadId,
                turnId,
                code: "APPROVAL_DENIED",
                messageZh: "用户拒绝了命令执行",
              });
              return;
            }
          }
        }
      }
      if (!cancelled) {
        if (
          ctx.role === "captain" &&
          (ctx.userMessage.includes("分派") ||
            ctx.userMessage.includes("assign"))
        ) {
          const failMember =
            ctx.userMessage.includes("成员失败") || ctx.userMessage.includes("member_fail");
          const wantSummary =
            ctx.userMessage.includes("汇总") || ctx.userMessage.includes("summarize");
          const block = JSON.stringify(
            {
              version: 1,
              assignments: [
                {
                  memberBotId: "review",
                  brief: failMember ? "模拟失败" : "只读审查最近改动",
                },
              ],
              summarize: wantSummary,
            },
            null,
            2,
          );
          sink({
            v: 1,
            type: "message.delta",
            threadId: ctx.threadId,
            turnId,
            delta: `\n\n计划已就绪。\n\`\`\`botmaestro-assignments\n${block}\n\`\`\`\n`,
          });
        }
        sink({
          v: 1,
          type: "turn.completed",
          threadId: ctx.threadId,
          turnId,
        });
      }
    };

    void run();

    return {
      turnId,
      interrupt: async () => {
        cancelled = true;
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

  async interrupt(_turnId: string): Promise<void> {
    /* handled via TurnHandle */
  }

  async respondApproval(
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<void> {
    const gate = this.approvalGates.get(approvalId);
    gate?.resolve(decision);
    this.approvalGates.delete(approvalId);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function waitApproval(
  gates: Map<string, { resolve: (d: ApprovalDecision) => void }>,
  approvalId: string,
): Promise<ApprovalDecision> {
  return new Promise((resolve) => {
    gates.set(approvalId, { resolve });
  });
}