import type {
  ApprovalDecision,
  EngineId,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";

export interface TurnContext {
  threadId: string;
  channelId: string;
  botId: string;
  teamId?: string;
  role?: "captain" | "member";
  system: string;
  userMessage: string;
  cwd: string;
  images?: { mime: string; base64: string }[];
  /** 来自 NDJSON 的近期对话（不含当前 userMessage） */
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}

export interface TurnHandle {
  turnId: string;
  interrupt: () => Promise<void>;
}

export interface EngineDriver {
  readonly engine: EngineId;
  probe(): Promise<ProbeResult>;
  startTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
  ): Promise<TurnHandle>;
  interrupt(turnId: string): Promise<void>;
  respondApproval(
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<void>;
}