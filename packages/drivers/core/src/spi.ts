import type {
  AgentUsage,
  ApprovalDecision,
  EngineId,
  McpServer,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";

/**
 * 引擎能力声明（TECH v0.7 §0/§1.3）：凡是「这个引擎行不行」一律进声明，
 * UI 与编排层禁止出现 engine === 'xxx' 分支（drivers 内部除外）。
 */
export interface EngineCapabilities {
  /** 能否读官方用量接口（usage() 才会被调用） */
  usageProbe: boolean;
  /** 能否多配置目录账号（M2） */
  accounts: boolean;
  /** 生成中真插话（S2）；不声明则走 L2 打断并发送 */
  steer: boolean;
  /** 打断后能否确认进程退出（S1） */
  interruptSettle: boolean;
}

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
  /** 这个 Bot 勾选的 MCP。dsh 驱动不读它。 */
  mcpServers?: McpServer[];
  /** Harness 数据目录下的覆盖层。CLI 把本次 MCP 写在这里，不改用户全局配置。 */
  mcpConfigDir?: string;
}

export interface TurnHandle {
  turnId: string;
  interrupt: () => Promise<void>;
}

export interface EngineDriver {
  readonly engine: EngineId;
  /** 四引擎 v0.7 全部显式声明，缺省视为全 false。 */
  readonly capabilities: EngineCapabilities;
  probe(): Promise<ProbeResult>;
  /**
   * 返回该引擎可用的模型列表；未实现或引擎不支持时返回
   * supported=false / models=null，UI 据此退回手动输入。
   */
  listModels?(): Promise<ModelCatalog>;
  /** 读官方用量；capabilities.usageProbe 为真才被调用。解析失败返回 null（UI 显示「未知」而非报错）。 */
  usage?(): Promise<AgentUsage | null>;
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