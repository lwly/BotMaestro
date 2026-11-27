import type {
  ApprovalDecision,
  EngineId,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";

export interface TurnContext {
  threadId: string;
  /** 会话所属项目 id（v0.6：原 channelId 更名，驱动侧仅透传）。 */
  projectId: string;
  botId: string;
  teamId?: string;
  role?: "captain" | "member";
  /** Bot 配置的模型 id；驱动可自行回退到引擎默认模型。 */
  model?: string;
  system: string;
  userMessage: string;
  cwd: string;
  images?: { mime: string; base64: string }[];
  /** Harness 已把图片落盘后的绝对路径；驱动用其传给 CLI 或在提示词中引用。 */
  imagePaths?: string[];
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
  /**
   * 返回该引擎可用的模型列表；未实现或引擎不支持时返回
   * supported=false / models=null，UI 据此退回手动输入。
   */
  listModels?(): Promise<ModelCatalog>;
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