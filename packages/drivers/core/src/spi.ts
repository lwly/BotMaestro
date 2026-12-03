import type {
  AgentUsage,
  ApprovalDecision,
  EngineId,
  McpServer,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";
import type { ProcHandle, ProcessHost } from "./process-host.js";
import type { EngineCapabilities as ProtocolEngineCapabilities } from "@botmaestro/protocol";

/**
 * 引擎能力声明（TECH v0.7 §0/§1.3）：凡是「这个引擎行不行」一律进声明，
 * UI 与编排层禁止出现 engine === 'xxx' 分支（drivers 内部除外）。
 * 类型唯一来源是 protocol 的 EngineCapabilitiesSchema（经 ProbeResult 透出给 UI）。
 */
export type EngineCapabilities = ProtocolEngineCapabilities;

/** 多账号目录描述（TECH v0.7 §4.1）。 */
export interface EngineAccountDescriptor {
  /** 启动非默认账号时注入的配置目录环境变量（如 CODEX_HOME） */
  envVar: string;
  /** 账号目录里软链到本机默认账号对应路径的相对路径清单（共享 sessions/history，
   * 跨账号可续接同一 session）。已知坑（antumi 实测）：Codex 的 sqlite -wal/-shm
   * 不参与软链；Claude 钥匙串按 CLAUDE_CONFIG_DIR 原文哈希命名，路径写法须逐字节一致。 */
  readonly sharedLinks: readonly string[];
  /** 本机默认账号配置目录（支持 ~ 前缀）；缺省按引擎约定。 */
  defaultDir: string;
  /** 账号 env 下执行的登录子命令（如 codex login 的 ["login"]）。 */
  readonly loginCommand?: readonly string[];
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
  /**
   * 多账号支持描述（M2-A；capabilities.accounts 为真才有意义）：
   * harness 通用执行软链与环境变量注入，不为引擎写 if-else。
   */
  readonly accountDescriptor?: EngineAccountDescriptor;
  probe(): Promise<ProbeResult>;
  /**
   * 返回该引擎可用的模型列表；未实现或引擎不支持时返回
   * supported=false / models=null，UI 据此退回手动输入。
   */
  listModels?(): Promise<ModelCatalog>;
  /**
   * 读官方用量；capabilities.usageProbe 为真才被调用。解析失败返回 null（UI 显示「未知」而非报错）。
   * accountEnv：M2 按账号探测时注入的配置目录 env（如 CODEX_HOME）；缺省读本机默认账号。
   */
  usage?(accountEnv?: Record<string, string>): Promise<AgentUsage | null>;
  /**
   * 在账号 env 下执行登录子命令（M2-A）；仅 capabilities.accounts 为真才实现。
   * driver 自行解析二进制与登录参数；env 由调用方给出账号目录注入。
   */
  loginWith?(accountEnv: Record<string, string>, host: ProcessHost): Promise<ProcHandle>;
  /**
   * L1 真插话（TECH §7；capabilities.steer 为真才实现）：严格消息——确认回合
   * 在跑才写出，不排队不新开回合。返回 "refused" 时调用方记 steer-refused:<ref>
   * 并**不降级重试**。未实现的引擎走 L2 打断并发送。
   */
  steer?(turnId: string, text: string): Promise<"ok" | "refused">;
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