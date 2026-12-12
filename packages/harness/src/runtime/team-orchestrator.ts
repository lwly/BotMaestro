import { randomUUID } from "node:crypto";
import { parseAssignmentsFromCaptainText } from "@botmaestro/protocol";
import type { RuntimeEvent, SessionMeta, TeamMeta } from "@botmaestro/protocol";
import type { TranscriptLine, TranscriptStore } from "../persistence/transcript-store.js";
import {
  attachMcpConfigDir,
  buildCaptainSummaryTurnContext,
  buildMemberTurnContext,
  buildTeamSessionTurnContext,
  type MemberTurnOutcome,
  type MessageCapabilities,
} from "../domain/turn-context.js";
import { CapabilityStore } from "../persistence/capability-store.js";
import type { Registry } from "../domain/registry.js";
import type { EventHub } from "../events/event-hub.js";
import type { TurnContextInput, TurnManager } from "./turn-manager.js";
import { withTranscriptHistory } from "../domain/transcript-history.js";
import { saveUploads } from "../persistence/uploads.js";
import type { BotMeta } from "@botmaestro/protocol";

export class TeamOrchestrator {
  private readonly abortByThread = new Map<string, AbortController>();

  constructor(
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    private readonly turns: TurnManager,
    private readonly hub: EventHub,
    private readonly dataDir: string,
  ) {}

  abortThread(threadId: string): void {
    this.abortByThread.get(threadId)?.abort();
  }

  private runSignal(threadId: string): AbortSignal {
    const prior = this.abortByThread.get(threadId);
    if (prior) prior.abort();
    const ac = new AbortController();
    this.abortByThread.set(threadId, ac);
    return ac.signal;
  }

  private endRun(threadId: string, signal: AbortSignal): void {
    const ac = this.abortByThread.get(threadId);
    if (ac?.signal === signal) {
      this.abortByThread.delete(threadId);
    }
  }

  /**
   * 小队会话回合：用户入口仍是队长（TECH §1.6）；threadId = sessionId。
   * recovery（重启恢复重排队）携带时：沿用原 queueId / messageId，
   * 跳过 transcript 用户行重写与 uploads 重存，编排续跑钩子不变。
   */
  async runTeamTurn(
    session: SessionMeta,
    userText: string,
    images?: { mime: string; base64: string }[],
    extra?: MessageCapabilities,
    recovery?: { queueId: string; messageId: string; imagePaths?: string[] },
  ): Promise<
    | { turnId: string; threadId: string; status: "started" }
    | { turnId: string; threadId: string; status: "queued"; queuePosition: number }
  > {
    const team = this.registry.requireTeam(session.targetId);
    const captain = this.registry.requireBot(team.captainBotId);
    const caps = await new CapabilityStore(this.dataDir).snapshot();
    const ctx = attachMcpConfigDir(
      buildTeamSessionTurnContext(this.registry, session, team, userText, caps, extra),
      this.dataDir,
    );
    if (recovery?.imagePaths?.length) {
      ctx.imagePaths = recovery.imagePaths;
    } else if (images?.length) {
      ctx.images = images;
      ctx.imagePaths = await saveUploads(this.dataDir, ctx.threadId, images);
    }
    const messageId = recovery?.messageId ?? randomUUID();
    const input: TurnContextInput = {
      threadId: ctx.threadId,
      resolve: () =>
        withTranscriptHistory(this.transcripts, ctx, { excludeMessageId: messageId }),
    };

    if (!recovery) {
      await this.transcripts.append(ctx.threadId, {
        kind: "message",
        role: "user",
        text: userText,
        ts: new Date().toISOString(),
        messageId,
        ...(images?.length ? { images } : {}),
      });
    }

    try {
      return await this.startTurn(input, captain, {
        queue: true,
        ...(recovery ? { queueId: recovery.queueId, forceQueue: true } : {}),
        persist: {
          sessionId: ctx.threadId,
          messageId,
          text: userText,
          ...(ctx.imagePaths?.length ? { imagePaths: ctx.imagePaths } : {}),
          ...(extra?.skillIds?.length ? { skillIds: extra.skillIds } : {}),
          ...(extra?.mcpServerIds?.length ? { mcpServerIds: extra.mcpServerIds } : {}),
        },
        onStarted: ({ turnId, threadId }) => {
          this.turns.holdThread(threadId);
          void this.continueAfterCaptain(session, team, threadId, turnId);
        },
      });
    } catch (err) {
      await this.publishStartFailure(ctx.threadId, err);
      throw err;
    }
  }

  private async continueAfterCaptain(
    session: SessionMeta,
    team: TeamMeta,
    threadId: string,
    captainTurnId: string,
  ): Promise<void> {
    const signal = this.runSignal(threadId);
    try {
      await this.waitForTurnEnd(threadId, captainTurnId, signal);
      if (signal.aborted) return;

      const captain = this.registry.requireBot(team.captainBotId);
      const captainText = await this.readTurnText(threadId, captainTurnId);
      const block = parseAssignmentsFromCaptainText(captainText);

      if (!block || block.assignments.length === 0) {
        await this.hub.publish(threadId, {
          v: 1,
          type: "team.orchestration.completed",
          threadId,
          turnId: captainTurnId,
          teamId: team.id,
        });
        return;
      }

      const outcomes: MemberTurnOutcome[] = [];

      for (const entry of block.assignments) {
        if (signal.aborted) return;
        if (!team.memberBotIds.includes(entry.memberBotId)) continue;
        const member = this.registry.requireBot(entry.memberBotId);

        await this.hub.publish(threadId, {
          v: 1,
          type: "team.member.assigned",
          threadId,
          turnId: captainTurnId,
          teamId: team.id,
          memberBotId: entry.memberBotId,
          brief: entry.brief,
        });

        const mctx = attachMcpConfigDir(
          buildMemberTurnContext(
            this.registry,
            session,
            team,
            entry.memberBotId,
            entry.brief,
            await new CapabilityStore(this.dataDir).snapshot(),
          ),
          this.dataDir,
        );
        const memberCtx = await withTranscriptHistory(this.transcripts, mctx);
        const { turnId: memberTurnId } = await this.startTurn(memberCtx, member, { continuation: true });

        await this.hub.publish(threadId, {
          v: 1,
          type: "team.member.started",
          threadId,
          turnId: memberTurnId,
          teamId: team.id,
          memberBotId: entry.memberBotId,
        });

        await this.waitForTurnEnd(threadId, memberTurnId, signal);
        if (signal.aborted) return;
        const end = await this.readTurnEnd(threadId, memberTurnId);

        if (end.failed) {
          const failureMessage = end.messageZh ?? "成员 turn 失败";
          await this.note(
            threadId,
            memberTurnId,
            `成员 ${entry.memberBotId} 失败：${failureMessage}`,
          );
          outcomes.push({
            memberBotId: entry.memberBotId,
            text: "",
            failed: true,
            failureMessage,
          });
          continue;
        }

        const memberText = await this.readTurnText(threadId, memberTurnId);
        outcomes.push({
          memberBotId: entry.memberBotId,
          text: memberText,
          failed: false,
        });

        await this.hub.publish(threadId, {
          v: 1,
          type: "team.member.completed",
          threadId,
          turnId: memberTurnId,
          teamId: team.id,
          memberBotId: entry.memberBotId,
        });
      }

      if (block.summarize && outcomes.length > 0 && !signal.aborted) {
        const summaryCtx = attachMcpConfigDir(
          buildCaptainSummaryTurnContext(
            this.registry,
            session,
            team,
            outcomes,
            await new CapabilityStore(this.dataDir).snapshot(),
          ),
          this.dataDir,
        );
        const summaryRich = await withTranscriptHistory(this.transcripts, summaryCtx);
        const { turnId: summaryTurnId } = await this.startTurn(summaryRich, captain, { continuation: true });
        await this.waitForTurnEnd(threadId, summaryTurnId, signal);
        if (signal.aborted) return;
      }

      await this.hub.publish(threadId, {
        v: 1,
        type: "team.orchestration.completed",
        threadId,
        turnId: captainTurnId,
        teamId: team.id,
      });
    } catch (err) {
      console.error("小队编排失败", err);
      const message = err instanceof Error ? err.message : "小队编排失败";
      try {
        await this.note(threadId, captainTurnId, `小队编排中断：${message}`);
      } catch (noteErr) {
        console.error("小队编排失败且无法写入说明", noteErr);
      }
      try {
        await this.hub.publish(threadId, {
          v: 1,
          type: "team.orchestration.completed",
          threadId,
          turnId: captainTurnId,
          teamId: team.id,
        });
      } catch (endErr) {
        console.error("小队编排失败且无法结束编排", endErr);
      }
    } finally {
      const current = this.abortByThread.get(threadId);
      this.endRun(threadId, signal);
      if (current?.signal === signal) {
        this.turns.releaseThreadHold(threadId);
      }
    }
  }

  private async publishStartFailure(threadId: string, err: unknown): Promise<void> {
    const messageZh = err instanceof Error ? err.message : String(err);
    await this.hub
      .publish(threadId, {
        v: 1,
        type: "turn.failed",
        threadId,
        turnId: `failed-${randomUUID()}`,
        code: "TURN_START_FAILED",
        messageZh,
      })
      .catch((publishErr) => {
        console.error("小队消息启动失败事件落盘失败", publishErr);
      });
  }

  private async note(threadId: string, turnId: string, text: string): Promise<void> {
    await this.hub.publish(threadId, {
      v: 1,
      type: "system.note",
      threadId,
      turnId,
      text,
    });
    // 同时落盘一条系统消息行：system.note 只进 runtime 事件流（SSE 实时），
    // 不写 message 行会让历史回放/下轮队长上下文看不到成员失败原因
    await this.transcripts.append(threadId, {
      kind: "message",
      role: "system",
      text,
      ts: new Date().toISOString(),
    });
  }

  private async waitForTurnEnd(
    threadId: string,
    turnId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) return;

    const end = await this.readTurnEnd(threadId, turnId);
    if (end.seen) return;

    return new Promise((resolve) => {
      const onAbort = () => {
        unsub();
        resolve();
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      const unsub = this.hub.subscribe(threadId, (ev) => {
        if (ev.turnId !== turnId) return;
        if (ev.type === "turn.completed" || ev.type === "turn.failed") {
          signal?.removeEventListener("abort", onAbort);
          unsub();
          resolve();
        }
      });
    });
  }

  private async readTurnEnd(
    threadId: string,
    turnId: string,
  ): Promise<{ seen: boolean; failed: boolean; messageZh?: string }> {
    const events = await this.readTurnEventsSafe(threadId, turnId);
    for (const { event: ev } of events) {
      if (ev.turnId !== turnId) continue;
      if (ev.type === "turn.failed") {
        return { seen: true, failed: true, messageZh: ev.messageZh };
      }
      if (ev.type === "turn.completed") {
        return { seen: true, failed: false };
      }
    }
    return { seen: false, failed: false };
  }

  private async startTurn(
    ctx: TurnContextInput,
    bot: BotMeta,
    opts: Parameters<TurnManager["startBotTurn"]>[2] = {},
  ) {
    return this.turns.startBotTurn(ctx, bot, opts);
  }

  private async readTurnText(threadId: string, turnId: string): Promise<string> {
    const events = await this.readTurnEventsSafe(threadId, turnId);
    let text = "";
    for (const { event: ev } of events) {
      if (ev.type === "message.delta" && ev.turnId === turnId) {
        text += ev.delta;
      }
    }
    return text;
  }

  /**
   * M4-2：优先走 readTurnEvents 的 turn 行号索引（只解析命中行），
   * 读不到（索引未收录/异常）再降级 readAll 全量兜底，保证正确性。
   */
  private async readTurnEventsSafe(
    threadId: string,
    turnId: string,
  ): Promise<{ sseId: string; event: RuntimeEvent }[]> {
    try {
      const events = await this.transcripts.readTurnEvents(threadId, turnId);
      if (events.length > 0) return events;
    } catch (err) {
      console.warn("readTurnEvents 索引查询失败，降级 readAll", err);
    }
    const lines = await this.transcripts.readAll(threadId);
    return lines
      .filter(
        (line): line is Extract<TranscriptLine, { kind: "runtime" }> =>
          line.kind === "runtime" && line.event.turnId === turnId,
      )
      .map((line) => ({ sseId: line.sseId, event: line.event }));
  }
}
