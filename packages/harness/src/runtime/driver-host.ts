import { createCodeBuddyDriver } from "@botmaestro/driver-codebuddy";
import { createCodexDriver } from "@botmaestro/driver-codex";
import { createCursorDriver } from "@botmaestro/driver-cursor";
import { createDeepSeekDriver } from "@botmaestro/driver-deepseek";
import { createDevinDriver } from "@botmaestro/driver-devin";
import { createClaudeDriver } from "@botmaestro/driver-claude";
import { createOpencodeDriver } from "@botmaestro/driver-opencode";
import { createKiroDriver } from "@botmaestro/driver-kiro";
import { createCopilotDriver } from "@botmaestro/driver-copilot";
import { createQoderDriver } from "@botmaestro/driver-qoder";
import { createQoderCnDriver } from "@botmaestro/driver-qodercn";
import { createGrokDriver } from "@botmaestro/driver-grok";
import { createGeminiDriver } from "@botmaestro/driver-gemini";
import type { EngineDriver } from "@botmaestro/driver-core";
import { createProcessHost, DaemonProcessHost } from "@botmaestro/driver-core";
import type { AgentUsage, EngineId, ModelCatalog, ProbeResult } from "@botmaestro/protocol";

const ENGINE_ORDER: EngineId[] = [
  "cursor",
  "codex",
  "codebuddy",
  "deepseek",
  "devin",
  "claude",
  "opencode",
  "kiro",
  "copilot",
  "qoder",
  "qodercn",
  "grok",
  "gemini",
];

/** 用量缓存条目：支持探测的引擎带读数，不支持的单独列出（UI 显示「暂不支持」）。 */
export type UsageSnapshot = {
  usages: AgentUsage[];
  unsupported: EngineId[];
  fetchedAt: number;
};

export type UsageListener = (snapshot: UsageSnapshot) => void;

/** 按账号探测目标（M2）：default 账号 accountId 缺省；env 为账号目录注入。 */
export type AccountUsageTarget = { accountId?: string; env: Record<string, string> };
export type AccountTargetsProvider = (
  engine: EngineId,
) => Promise<AccountUsageTarget[]>;

export class DriverHost {
  private readonly drivers: Map<EngineId, EngineDriver>;
  /** 最近一次探测结果缓存：/health 立即返回，不被真实 CLI 探测（~10s）阻塞。 */
  private probes: ProbeResult[];
  private probing: Promise<void> | null = null;
  /** 用量缓存与并发合并；仅 capabilities.usageProbe 的引擎会被调用。 */
  private usageCache: UsageSnapshot | null = null;
  private usageLoading: Promise<UsageSnapshot> | null = null;
  private readonly usageListeners = new Set<UsageListener>();
  /** daemon 宿主（daemon 模式）；对账/孤儿清理用，进程内模式为 null。 */
  readonly daemonHost: DaemonProcessHost | null;
  /** 账号探测目标提供方（M2，AppContext 注入）；未注入时只探测默认账号。 */
  private accountTargetsProvider: AccountTargetsProvider | null = null;

  constructor(drivers?: Map<EngineId, EngineDriver>) {
    // M3：BOTMAESTRO_DAEMON_SOCKET 设置时进程统一由 daemon 持有；缺省进程内宿主（行为不变）
    const host = createProcessHost();
    this.daemonHost = host instanceof DaemonProcessHost ? host : null;
    this.drivers = drivers ?? new Map<EngineId, EngineDriver>([
      ["cursor", createCursorDriver(host)],
      ["codex", createCodexDriver(host)],
      ["codebuddy", createCodeBuddyDriver(host)],
      ["deepseek", createDeepSeekDriver(host)],
      ["devin", createDevinDriver(host)],
      ["claude", createClaudeDriver(host)],
      ["opencode", createOpencodeDriver(host)],
      ["kiro", createKiroDriver(host)],
      ["copilot", createCopilotDriver(host)],
      ["qoder", createQoderDriver(host)],
      ["qodercn", createQoderCnDriver(host)],
      ["grok", createGrokDriver(host)],
      ["gemini", createGeminiDriver(host)],
    ]);
    this.probes = ENGINE_ORDER.map((engine) => ({
      engine,
      installed: false,
      version: null,
      loggedIn: null,
      detail: "正在探测引擎…",
    }));
    // 启动时后台预热缓存
    void this.refreshProbes();
  }

  getDriver(engine: EngineId): EngineDriver | undefined {
    return this.drivers.get(engine);
  }

  /** /health 用：立即返回最近一次探测缓存。 */
  get cachedProbes(): ProbeResult[] {
    return this.probes;
  }

  /** 真实探测所有引擎并更新缓存；并发调用会被合并为一次。 */
  async refreshProbes(): Promise<ProbeResult[]> {
    if (this.probing) {
      await this.probing;
      return this.probes;
    }
    this.probing = (async () => {
      const results: ProbeResult[] = [];
      for (const engine of ENGINE_ORDER) {
        const driver = this.drivers.get(engine);
        if (driver) {
          // 并入能力声明，UI 据此显隐账号管理/用量等功能（禁止引擎名分支）
          results.push({ ...(await driver.probe()), capabilities: driver.capabilities });
        } else {
          results.push({
            engine,
            installed: false,
            version: null,
            loggedIn: null,
            detail: "Driver 未注册",
          });
        }
      }
      this.probes = results;
    })();
    try {
      await this.probing;
    } finally {
      this.probing = null;
    }
    return this.probes;
  }

  async listModels(engine: EngineId): Promise<ModelCatalog> {
    const driver = this.drivers.get(engine);
    if (!driver?.listModels) {
      return {
        engine,
        supported: false,
        models: null,
        detail: "Driver 未注册或未实现模型列表",
      };
    }
    return driver.listModels();
  }

  /** 订阅用量刷新通知（usage.updated）；返回取消函数。 */
  onUsageUpdated(fn: UsageListener): () => void {
    this.usageListeners.add(fn);
    return () => this.usageListeners.delete(fn);
  }

  /** 注入账号探测目标提供方（AppContext 创建 AgentAccountsService 后调用）。 */
  setAccountTargets(provider: AccountTargetsProvider): void {
    this.accountTargetsProvider = provider;
  }

  /** 最近一次用量快照缓存；未刷新过为 null。 */
  get cachedUsage(): UsageSnapshot | null {
    return this.usageCache;
  }

  /**
   * 聚合所有支持探测引擎的用量（沿用 refreshProbes 的并发合并模式）。
   * driver.usage() 抛错或返回 null 时该引擎不进 usages（UI 显示「未知」）。
   */
  async usageAll(): Promise<UsageSnapshot> {
    if (this.usageLoading) {
      return this.usageLoading;
    }
    this.usageLoading = (async () => {
      const usages: AgentUsage[] = [];
      const unsupported: EngineId[] = [];
      await Promise.all(
        ENGINE_ORDER.map(async (engine) => {
          const driver = this.drivers.get(engine);
          if (!driver) {
            unsupported.push(engine);
            return;
          }
          if (!driver.capabilities.usageProbe || !driver.usage) {
            unsupported.push(engine);
            return;
          }
          // M2：按账号探测——default 账号在前，其余账号经 env 注入分别请求（结果保持目标顺序）
          const targets = this.accountTargetsProvider
            ? await this.accountTargetsProvider(engine).catch(() => [{ env: {} } as AccountUsageTarget])
            : [{ env: {} }];
          const collected = (
            await Promise.all(
              targets.map(async (target): Promise<AgentUsage | null> => {
                try {
                  const usage = await driver.usage!(target.env);
                  if (!usage) return null;
                  return {
                    ...usage,
                    ...(target.accountId ? { account: target.accountId } : {}),
                  };
                } catch {
                  // 单账号失败不影响其它账号（UI 对该账号显示「未知」）
                  return null;
                }
              }),
            )
          ).filter((entry): entry is AgentUsage => entry !== null);
          if (collected.length === 0) {
            unsupported.push(engine);
          } else {
            usages.push(...collected);
          }
        }),
      );
      const snapshot: UsageSnapshot = { usages, unsupported, fetchedAt: Date.now() };
      this.usageCache = snapshot;
      for (const fn of this.usageListeners) {
        try {
          fn(snapshot);
        } catch {
          // 监听器异常不影响刷新
        }
      }
      return snapshot;
    })();
    try {
      return await this.usageLoading;
    } finally {
      this.usageLoading = null;
    }
  }

  async probeAll(): Promise<ProbeResult[]> {
    return this.refreshProbes();
  }
}
