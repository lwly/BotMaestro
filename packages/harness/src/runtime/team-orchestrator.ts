import { parseAssignmentsFromCaptainText } from "@botmaestro/protocol";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import {
  buildMemberTurnContext,
  buildTeamTurnContext,
} from "../domain/turn-context.js";
import type { Registry } from "../domain/registry.js";
import type { EventHub } from "../events/event-hub.js";
import type { TurnManager } from "./turn-manager.js";

export class TeamOrchestrator {
  constructor(
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    private readonly turns: TurnManager,
    private readonly hub: EventHub,
  ) {}

  async runTeamTurn(
    channelId: string,
    teamId: string,
    userText: string,
  ): Promise<{ turnId: string; threadId: string; status: "started" }> {
    this.registry.assertTeamOnChannel(channelId, teamId);
    const team = this.registry.requireTeam(teamId);
    const captain = this.registry.requireBot(team.captainBotId);
    const ctx = buildTeamTurnContext(this.registry, channelId, team, userText);

    await this.transcripts.append(ctx.threadId, {
      kind: "message",
      role: "user",
      text: userText,
      ts: new Date().toISOString(),
    });

    const { turnId, threadId } = await this.turns.startBotTurn(ctx, captain);
    void this.continueAfterCaptain(channelId, teamId, threadId, turnId);
    return { turnId, threadId, status: "started" };
  }

  private async continueAfterCaptain(
    channelId: string,
    teamId: string,
    threadId: string,
    captainTurnId: string,
  ): Promise<void> {
    await this.waitForTurnEnd(threadId, captainTurnId);
    const team = this.registry.requireTeam(teamId);
    const captainText = await this.readTurnText(threadId, captainTurnId);
    const block = parseAssignmentsFromCaptainText(captainText);

    if (!block || block.assignments.length === 0) {
      await this.hub.publish(threadId, {
        v: 1,
        type: "team.orchestration.completed",
        threadId,
        turnId: captainTurnId,
        teamId,
      });
      return;
    }

    for (const entry of block.assignments) {
      if (!team.memberBotIds.includes(entry.memberBotId)) continue;
      const member = this.registry.requireBot(entry.memberBotId);

      await this.hub.publish(threadId, {
        v: 1,
        type: "team.member.assigned",
        threadId,
        turnId: captainTurnId,
        teamId,
        memberBotId: entry.memberBotId,
        brief: entry.brief,
      });

      const mctx = buildMemberTurnContext(
        this.registry,
        channelId,
        team,
        entry.memberBotId,
        entry.brief,
      );
      const { turnId: memberTurnId } = await this.turns.startBotTurn(mctx, member);

      await this.hub.publish(threadId, {
        v: 1,
        type: "team.member.started",
        threadId,
        turnId: memberTurnId,
        teamId,
        memberBotId: entry.memberBotId,
      });

      await this.waitForTurnEnd(threadId, memberTurnId);

      await this.hub.publish(threadId, {
        v: 1,
        type: "team.member.completed",
        threadId,
        turnId: memberTurnId,
        teamId,
        memberBotId: entry.memberBotId,
      });
    }

    await this.hub.publish(threadId, {
      v: 1,
      type: "team.orchestration.completed",
      threadId,
      turnId: captainTurnId,
      teamId,
    });
  }

  private async waitForTurnEnd(threadId: string, turnId: string): Promise<void> {
    const lines = await this.transcripts.readAll(threadId);
    for (const line of lines) {
      if (line.kind !== "runtime") continue;
      const ev = line.event;
      if (
        ev.turnId === turnId &&
        (ev.type === "turn.completed" || ev.type === "turn.failed")
      ) {
        return;
      }
    }

    return new Promise((resolve) => {
      const unsub = this.hub.subscribe(threadId, (ev) => {
        if (ev.turnId !== turnId) return;
        if (ev.type === "turn.completed" || ev.type === "turn.failed") {
          unsub();
          resolve();
        }
      });
    });
  }

  private async readTurnText(threadId: string, turnId: string): Promise<string> {
    const lines = await this.transcripts.readAll(threadId);
    let text = "";
    for (const line of lines) {
      if (line.kind !== "runtime") continue;
      const ev = line.event;
      if (ev.type === "message.delta" && ev.turnId === turnId) {
        text += ev.delta;
      }
    }
    return text;
  }
}