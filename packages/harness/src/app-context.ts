import { join } from "node:path";
import type { MigrationSummary } from "@botmaestro/protocol";
import type { HarnessConfig } from "./config.js";
import { Registry } from "./domain/registry.js";
import { EventHub } from "./events/event-hub.js";
import { ApprovalRulesStore } from "./persistence/approval-rules-store.js";
import { CapabilityStore } from "./persistence/capability-store.js";
import { PendingApprovalsStore } from "./persistence/pending-approvals-store.js";
import { TranscriptStore } from "./persistence/transcript-store.js";
import { QueueStore } from "./persistence/queue-store.js";
import { DriverHost, type AccountUsageTarget } from "./runtime/driver-host.js";
import { PermissionBroker } from "./runtime/permission-broker.js";
import { TeamOrchestrator } from "./runtime/team-orchestrator.js";
import { TurnManager } from "./runtime/turn-manager.js";
import { AccountService } from "./services/account-service.js";
import { AgentAccountsService } from "./services/agent-accounts-service.js";
import { reconcileDaemonProcs, reattachKeptTurns } from "./services/daemon-reconcile.js";
import { StallWatch } from "./runtime/stall-watch.js";
import { TaskService } from "./services/task-service.js";
import { SchedulerService } from "./services/scheduler-service.js";
import { BotService } from "./services/bot-service.js";
import { ProjectService } from "./services/project-service.js";
import { SessionService } from "./services/session-service.js";
import { TeamService } from "./services/team-service.js";
import { ChatService } from "./services/chat-service.js";
import { SettingsService } from "./services/settings-service.js";
import { SyncClient } from "./services/sync/sync-client.js";
import { RelayClient } from "./services/relay/relay-client.js";

export class AppContext {
  readonly registry: Registry;
  readonly transcripts: TranscriptStore;
  readonly hub: EventHub;
  readonly driverHost: DriverHost;
  readonly approvalRules: ApprovalRulesStore;
  readonly broker: PermissionBroker;
  readonly turns: TurnManager;
  readonly orchestrator: TeamOrchestrator;
  readonly chat: ChatService;
  readonly settings: SettingsService;
  readonly account: AccountService;
  readonly sync: SyncClient;
  readonly projects: ProjectService;
  readonly sessions: SessionService;
  readonly bots: BotService;
  readonly teams: TeamService;
  /** 引擎多账号目录管理（M2-A）。 */
  readonly agentAccounts: AgentAccountsService;
  /** turn.stalled 软提示（M3-2）。 */
  readonly stallWatch: StallWatch;
  /** 任务看板（M3-5，Task 寄生 Session）。 */
  readonly tasks: TaskService;
  /** 定时调度（M3-6）。 */
  readonly scheduler: SchedulerService;
  readonly capabilities: CapabilityStore;
  /** 本次启动执行过的 v0.5→v0.6 迁移摘要；未迁移为 null（/health.lastMigration）。 */
  readonly lastMigration: MigrationSummary | null;
  /**
   * 远程指挥 Relay Client；仅 relayEnabled 时实例化（create 后附加，
   * 避免 RelayClient ↔ AppContext 构造循环依赖）。
   */
  relay: RelayClient | null;
  /**
   * 启动恢复串行链（daemon 对账 → 回挂 → 排队恢复+压实 → 冷数据压缩）。
   * 测试或嵌入方需要「恢复落定后再操作」的口径时可 await；正常运行不阻塞接请求。
   */
  startupRecovery: Promise<void> = Promise.resolve();

  private constructor(
    readonly config: HarnessConfig,
    registry: Registry,
    transcripts: TranscriptStore,
    hub: EventHub,
    driverHost: DriverHost,
    approvalRules: ApprovalRulesStore,
    broker: PermissionBroker,
    turns: TurnManager,
    orchestrator: TeamOrchestrator,
    chat: ChatService,
    settings: SettingsService,
    account: AccountService,
    sync: SyncClient,
    projects: ProjectService,
    sessions: SessionService,
    bots: BotService,
    teams: TeamService,
    lastMigration: MigrationSummary | null,
    agentAccounts: AgentAccountsService,
    stallWatch: StallWatch,
    tasks: TaskService,
    scheduler: SchedulerService,
  ) {    this.registry = registry;
    this.transcripts = transcripts;
    this.hub = hub;
    this.driverHost = driverHost;
    this.approvalRules = approvalRules;
    this.broker = broker;
    this.turns = turns;
    this.orchestrator = orchestrator;
    this.chat = chat;
    this.settings = settings;
    this.account = account;
    this.sync = sync;
    this.projects = projects;
    this.sessions = sessions;
    this.bots = bots;
    this.teams = teams;
    this.agentAccounts = agentAccounts;
    this.stallWatch = stallWatch;
    this.tasks = tasks;
    this.scheduler = scheduler;
    this.capabilities = new CapabilityStore(config.dataDir);
    this.lastMigration = lastMigration;
    this.relay = null;
  }

  static async create(
    config: HarnessConfig,
    lastMigration: MigrationSummary | null = null,
  ): Promise<AppContext> {
    const registry = await Registry.load(config.dataDir);
    const transcripts = new TranscriptStore(config.dataDir);
    const hub = new EventHub(transcripts);
    const driverHost = new DriverHost();
    const approvalRules = new ApprovalRulesStore(config.dataDir);
    await approvalRules.load();
    const pendingApprovals = new PendingApprovalsStore(config.dataDir);
    const broker = new PermissionBroker(
      hub,
      config.dataDir,
      approvalRules,
      config.approvalTimeoutMs,
      pendingApprovals,
    );
    const queueStore = new QueueStore(config.dataDir);
    const turns = new TurnManager(
      driverHost,
      hub,
      broker,
      config.maxGlobalActiveTurns,
      config.maxQueuedTurnsPerSession,
      queueStore,
    );
    const orchestrator = new TeamOrchestrator(
      registry,
      transcripts,
      turns,
      hub,
      config.dataDir,
    );
    const chat = new ChatService(registry, transcripts, turns, orchestrator, config.dataDir, driverHost, hub, queueStore);
    const settings = new SettingsService(config, approvalRules);
    const sharedUsersDir =
      config.syncMode === "mock"
        ? join(config.syncMockDir, "account")
        : undefined;
    const account = await AccountService.create(config.dataDir, {
      sharedUsersDir,
      remote: config.syncMode === "remote",
      remoteBaseUrl: config.syncBaseUrl,
    });
    const sync = await SyncClient.create(
      {
        dataDir: config.dataDir,
        mode: config.syncMode,
        mockDir: config.syncMockDir,
        baseUrl: config.syncBaseUrl,
      },
      account,
      registry,
      transcripts,
    );
    const projects = new ProjectService(registry, config.dataDir, transcripts);
    const sessions = new SessionService(registry, config.dataDir, transcripts);
    const bots = new BotService(registry, config.dataDir, transcripts);
    const teams = new TeamService(registry, config.dataDir, transcripts);
    const agentAccounts = new AgentAccountsService(settings, (engine) =>
      driverHost.getDriver(engine),
    );
    const stallWatch = new StallWatch(hub);
    const tasks = new TaskService(config.dataDir, sessions);
    await tasks.load();
    // M5-1：会话宿主身份校验（删除/换 target 拦截）+ 回合生命周期钩子（task-turn）
    // 注入 ChatService（构造顺序 ChatService 先于 TaskService，此处后置注入）。
    sessions.setTaskHostGuard((sessionId, action) => tasks.guardTaskHost(sessionId, action));
    chat.setTaskService(tasks);
    const scheduler = new SchedulerService(config.dataDir, chat, tasks);
    await scheduler.load();
    // 按账号用量探测（M2-4）：default 账号在前，其余账号经账号目录 env 注入
    driverHost.setAccountTargets(async (engine) => {
      const targets: AccountUsageTarget[] = [{ accountId: undefined, env: {} }];
      for (const meta of (await agentAccounts.list(engine)).accounts) {
        targets.push({
          accountId: meta.id,
          env: await agentAccounts.envFor(engine, meta.id),
        });
      }
      return targets;
    });
    // M4-1 R5：重启恢复 pending 审批（读回落盘行、重建 Map、按剩余时间重设超时 timer）。
    // 顺序口径（GAP §M4-1）：broker.load → daemon 对账 → reattach。
    await broker.load((threadId) => {
      const session = registry.getSession(threadId);
      if (!session || session.targetType !== "bot") return undefined;
      const bot = registry.getBot(session.targetId);
      return bot ? driverHost.getDriver(bot.engine) : undefined;
    });
    const ctx = new AppContext(
      config,
      registry,
      transcripts,
      hub,
      driverHost,
      approvalRules,
      broker,
      turns,
      orchestrator,
      chat,
      settings,
      account,
      sync,
      projects,
      sessions,
      bots,
      teams,
      lastMigration,
      agentAccounts,
      stallWatch,
      tasks,
      scheduler,
    );
    // 启动恢复显式编排为一条串行链（顺序口径 GAP §M4-1）：
    //   daemon 对账 → 存活回合回挂 → 排队恢复+日志压实 → 冷数据压缩。
    // 此前各任务独立 fire-and-forget 并发执行：压实/compaction 与压缩会
    // 和恢复期间的写入竞态（queue 日志 add/del 被 rename 覆盖、transcript
    // 读后追加被 unlink）。串行链消除互相依赖任务的交叠；每步失败独立
    // 降级，不阻断后续步骤与启动。
    const recoverQueued = async (): Promise<void> => {
      try {
        const { recovered, dropped } = await chat.recoverQueuedMessages();
        if (recovered > 0 || dropped > 0) {
          console.info(`排队恢复：重排 ${recovered} 条、丢弃 ${dropped} 条已终态/失效消息`);
        }
      } catch (err) {
        console.warn("排队消息恢复失败", err);
      }
    };
    const compressCold = async (): Promise<void> => {
      // GAP-6：冷 transcript gzip 归档（读取透明，sync/relay 无感知）；失败不影响启动
      try {
        const { compressed, bytesSaved } = await transcripts.compressInactiveThreads();
        if (compressed.length > 0) {
          console.info(
            `transcript 冷数据压缩：${compressed.length} 个会话归档，释放 ${(bytesSaved / 1024 / 1024).toFixed(1)} MiB`,
          );
        }
      } catch (err) {
        console.warn("transcript 冷数据压缩失败", err);
      }
    };
    const reconcile = async (): Promise<void> => {
      // M3-2：daemon 模式启动对账（无认领 owner 的孤儿进程 kill）
      if (!ctx.driverHost.daemonHost) return;
      try {
        const { killed, kept, keptProcs } = await reconcileDaemonProcs(
          ctx.driverHost.daemonHost,
          registry,
        );
        if (killed.length > 0) {
          console.warn(
            `daemon 对账：已清理 ${killed.length} 个无认领孤儿进程（${killed.join(", ")}）`,
          );
        }
        if (kept.length > 0) {
          console.info(`daemon 对账：保留 ${kept.length} 个有主进程并续流`);
        }
        // M4-1 R6：保留的存活 turn 进程回挂 TurnManager（重建槽位接续终结监听）
        if (keptProcs.length > 0) {
          const reattached = await reattachKeptTurns(
            {
              turns: ctx.turns,
              transcripts: ctx.transcripts,
              registry,
              getDriver: (engine) => driverHost.getDriver(engine),
            },
            keptProcs,
          ).catch((err) => {
            console.warn("存活回合回挂失败", err);
            return [] as string[];
          });
          if (reattached.length > 0) {
            console.info(
              `daemon 对账：已回挂 ${reattached.length} 个存活回合（${reattached.join(", ")}）`,
            );
          }
        }
      } catch (err) {
        console.warn("daemon 对账失败（daemon 未就绪时稍后随重连生效）", err);
      }
    };
    // R7 持久化：重启恢复未终态的排队消息。daemon 模式下须排在
    // reattach 之后——存活回合先占回槽位，恢复消息才会正确排队而不是并发抢跑。
    ctx.startupRecovery = reconcile()
      .then(() => recoverQueued())
      .then(() => compressCold());
    void ctx.startupRecovery;
    stallWatch.start();
    scheduler.start();

    // 远程指挥：默认不随启动连接（BOTMAESTRO_RELAY_ENABLED=true 可开启），
    // 配对入口会按需拉起；启动即连接由 main.ts 负责
    if (config.relayEnabled) {
      ctx.relay = new RelayClient(ctx);
    }
    return ctx;
  }

  /** 远程指挥默认不启动；设置页首次生成配对码时按需拉起。 */
  async ensureRelay(): Promise<RelayClient> {
    if (!this.relay) {
      this.relay = new RelayClient(this);
    }
    await this.relay.start();
    return this.relay;
  }

  async shutdown(): Promise<void> {
    this.stallWatch.stop();
    this.scheduler.stop();
    if (this.relay) {
      await this.relay.stop();
    }
    // M4-1 R5：清掉审批超时 timer（落盘行保留给下次启动恢复）
    this.broker.dispose();
    // M5-1：释放 task-turn 钩子的 hub 监听
    this.chat.dispose();
    // 优雅退出策略：daemon 持有时默认保留引擎进程（重启后 reattach）；
    // terminate 或进程内宿主无法回挂时，维持旧行为退出前中断。
    if (this.config.shutdownTurns === "keep" && this.driverHost.daemonHost) {
      this.turns.abandonAll();
    } else {
      await this.turns.cancelAll();
    }
    await this.driverHost.daemonHost?.disconnect();
    this.hub.closeAll();
    await this.hub.flushHighwaters().catch(() => {});
    await this.transcripts.drain();
  }
}
