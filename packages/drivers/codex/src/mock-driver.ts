import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type { ApprovalDecision, ProbeResult, RuntimeEvent } from "@botmaestro/protocol";

const __dir = dirname(fileURLToPath(import.meta.url));

/** M0：不 spawn CLI，按 fixture 回放 JSONL 并映射为 RuntimeEvent。 */
export class CodexMockDriver implements EngineDriver {
  readonly engine = "codex" as const;

  async probe(): Promise<ProbeResult> {
    return {
      engine: "codex",
      installed: true,
      version: "mock",
      loggedIn: true,
      detail: "CodexMockDriver（fixture）",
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
          });
          await sleep(30);
        }
      }
      if (!cancelled) {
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
      },
    };
  }

  async interrupt(_turnId: string): Promise<void> {
    /* handled via TurnHandle */
  }

  async respondApproval(
    _approvalId: string,
    _decision: ApprovalDecision,
  ): Promise<void> {
    /* noop in mock */
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}