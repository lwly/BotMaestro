import { SendMessageRequestSchema } from "@botmaestro/protocol";
import { attachMcpConfigDir, buildBotSessionTurnContext } from "../domain/turn-context.js";
import { CapabilityStore } from "../persistence/capability-store.js";
import { withTranscriptHistory } from "../domain/transcript-history.js";
import type { Registry } from "../domain/registry.js";
import { saveUploads } from "../persistence/uploads.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";
import type { TeamOrchestrator } from "../runtime/team-orchestrator.js";
import type { TurnManager } from "../runtime/turn-manager.js";

export class ChatService {
  constructor(
    private readonly registry: Registry,
    private readonly transcripts: TranscriptStore,
    private readonly turns: TurnManager,
    private readonly orchestrator: TeamOrchestrator,
    private readonly dataDir: string,
  ) {}

  /**
   * 统一消息入口（Bot 与小队）：按 session.targetType 分派。
   * threadId ≡ sessionId；Bot 与小队两会话天然互不串线。
   */
  async sendMessage(
    sessionId: string,
    body: unknown,
  ): Promise<{ turnId: string; threadId: string; status: "started" }> {
    const payload = SendMessageRequestSchema.parse(body);
    const session = this.registry.requireSession(sessionId);

    const extra = {
      skillIds: payload.skillIds,
      mcpServerIds: payload.mcpServerIds,
    };

    if (session.targetType === "team") {
      return this.orchestrator.runTeamTurn(session, payload.text, payload.images, extra);
    }

    const bot = this.registry.requireBot(session.targetId);
    const caps = await new CapabilityStore(this.dataDir).snapshot();
    const ctx = attachMcpConfigDir(
      buildBotSessionTurnContext(this.registry, session, payload.text, caps, extra),
      this.dataDir,
    );
    if (payload.images?.length) {
      ctx.images = payload.images;
      ctx.imagePaths = await saveUploads(this.dataDir, ctx.threadId, payload.images);
    }
    const withHistory = await withTranscriptHistory(this.transcripts, ctx);

    await this.transcripts.append(ctx.threadId, {
      kind: "message",
      role: "user",
      text: payload.text,
      ts: new Date().toISOString(),
      ...(payload.images?.length ? { images: payload.images } : {}),
    });

    const { turnId, threadId } = await this.turns.startBotTurn(withHistory, bot);
    return { turnId, threadId, status: "started" };
  }

  /**
   * HTTP 与 relay RPC 共用。threadId 就是 sessionId（v0.6 起不含 `team:`）。
   * 小队会话要同时停掉编排器，否则当前成员结束后还会派下一个。
   */
  async interruptTurn(turnId: string): Promise<{ threadId: string }> {
    const { threadId } = await this.turns.interruptTurn(turnId);
    if (this.registry.getSession(threadId)?.targetType === "team") {
      this.orchestrator.abortThread(threadId);
    }
    return { threadId };
  }
}
