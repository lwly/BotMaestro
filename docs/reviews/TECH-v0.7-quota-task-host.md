# TECH v0.7 技术方案：额度·任务模型·进程宿主

| 字段 | 内容 |
|------|------|
| 版本 | v0.7 增量方案（对应 [PRD-v0.7-quota-task-host.md](./PRD-v0.7-quota-task-host.md)） |
| 日期 | 2026-12-02 |
| 原则 | 协议先行；能力声明制；发送先落盘；引擎差异止于 descriptor/driver，UI 与编排只查声明 |

---

## 0. 总体架构约定（沿用 + 补充）

依赖方向不变：`protocol` ← `drivers/*` ← `harness` ← `cli` / `ui` / `desktop`。本期新增两条纪律（借鉴 antumi 的工程决策）：

1. **能力声明制**：凡是"这个引擎行不行"（steering、多账号、用量探测、模型列表……）一律进 protocol 的 `EngineCapabilities`，UI/编排层禁止出现 `engine === 'codex'` 分支（drivers 内部除外）。
2. **发送先落盘**：一切对 CLI 的写入（发消息、插话、审批答复）先写会话 NDJSON，再发送，再回执；未获回执不自动重发。

---

## 1. M1-A 额度协议（移植 antumi `quota-pace.ts`）

### 1.1 数据模型（`packages/protocol/src/quota/types.ts`）

```ts
/** 一个用量窗口：官方只给百分比 + 重置时间，不给 token 数，全部按百分比计算。 */
export type UsageWindow = {
  kind: "five-hour" | "weekly" | "monthly" | "custom";
  usedPercent: number;      // 0..100，未知为 null
  resetsAt: number;         // epoch ms
  windowStartsAt: number;   // epoch ms
};

export type AgentUsage = {
  engine: EngineId;
  account?: string;         // M2 起按账号；缺省为引擎聚合
  windows: UsageWindow[];
  fetchedAt: number;        // 超过 QUOTA_STALE_MS 视为数据过时，不参与建议
};

export type QuotaState = "ok" | "tight" | "unknown" | "exhausted";
```

### 1.2 纯算法（`packages/protocol/src/quota/pace.ts`）

移植 antumi `packages/protocol/src/quota-pace.ts`（192 行，零依赖纯函数），导出五个函数，语义不变：

- `windowPace(window, now)`：按窗口已过去时间外推；过去 <10% 不判断；预计 >110% 判 `over`（偏快）；剩余时间 <1/4 且预计余量 ≥25% 判 `under`（用不完）。
- `agentAdvice(usage, now)` → `QuotaAdvice[]`：5h 用完/偏快→等重置；周月偏快→放慢或换引擎；只提示不代操作。
- `rankAgents(usages, engines, now)`：排序规则——有余量 > 偏快靠后 > 快过期剩很多靠前 > 重置时间。
- `recommendAgent(...)`：第一名明显好于第二名才推荐。
- `QUOTA_STALE_MS` 常量随协议导出。

**移植注意**：保留其判定阈值原值（10%/110%/25%/1/4）并在注释标注来源；antumi 文档中的判定样例转成 fixture 单测。中文文案（建议的展示话术）不移植，由 UI 层按 `QuotaAdvice.kind` 自行生成。

### 1.3 Driver SPI 扩展（`packages/drivers/core/src/spi.ts`）

```ts
export interface EngineCapabilities {
  usageProbe: boolean;      // 能否读官方用量接口
  accounts: boolean;        // 能否多配置目录账号（M2）
  steer: boolean;           // 生成中插话（S2）
  interruptSettle: boolean; // 打断后能否确认进程退出（S1）
}

export interface EngineDriver {
  // …现有成员不变…
  readonly capabilities: EngineCapabilities;      // 必填，四引擎 v0.7 全部显式声明
  usage?(): Promise<AgentUsage | null>;           // 可选：capabilities.usageProbe 为真才调用
}
```

### 1.4 Harness 与 UI

- `DriverHost` 增加 `usageAll(): Promise<AgentUsage[]>`：并发调用合并（沿用 `refreshProbes` 的合并模式），结果带 `fetchedAt` 缓存，SSE 推 `usage.updated` 事件。
- REST：`GET /engines/usage`（聚合）→ UI 用量卡片；建议与排序在 UI 侧调用 protocol 纯函数，Harness 不做展示逻辑。
- v0.7 样板：仅 codex driver 实现 `usage()`（Codex 官方用量接口，读当前账号窗口）。其余引擎 `usageProbe: false`，UI 显示「暂不支持」而非空卡片。

---

## 2. M1-B ProcessHost 接口抽象

### 2.1 现状与问题

`packages/harness/src/runtime/driver-host.ts` 目前只做驱动注册/探测/模型列表；子进程 spawn 散在各 driver 内部（`run-capture.ts` 的 `runCapture` 等）。进程生命周期没有统一宿主，是后续 daemon 拆分的最大障碍。

### 2.2 接口（`packages/drivers/core/src/process-host.ts`）

```ts
export type ProcSpec = {
  id: string;                       // 全局唯一，记入 transcript
  argv: string[];                   // 永远不经 shell
  cwd: string;
  env?: Record<string, string>;     // 账号/服务商注入走这里（M2）
  stdin?: { write(data: string): void };
  purpose: "turn" | "probe" | "usage" | "login";
};

export type ProcHandle = {
  id: string;
  pid: number;
  exit: Promise<{ code: number | null; signal: string | null }>;
  kill(sig?: "SIGTERM" | "SIGKILL"): Promise<void>;
};

/** v0.7 提供 InProcessHost（行为与现状等价）；M3 换成 DaemonProcessHost。 */
export interface ProcessHost {
  spawn(spec: ProcSpec): Promise<ProcHandle>;
  list(): Promise<Array<{ id: string; pid: number; purpose: string; alive: boolean }>>;
  /** 最近输出环形缓冲，供重连回放（daemon 版必需，进程内版可为空实现）。 */
  replay(id: string, maxBytes: number): Promise<string | null>;
}
```

### 2.3 平移步骤（行为零变化）

1. `run-capture.ts` 的 spawn 改走注入的 `ProcessHost`（drivers 构造函数新增可选参数，默认 `InProcessHost`，driver 自身无感知）。
2. `TurnHandle.interrupt` 内部的 kill 改经 `ProcHandle.kill`，保留现有 SIGTERM→宽限→SIGKILL 时序。
3. m4 门禁照跑：所有现有测试不改断言即通过为合入标准。

**明确不做**：本期不拆独立进程、不引入 node-pty（终端面板不在本期范围）。

---

## 3. M1-C 任务模型 DTO（只冻结类型）

### 3.1 建模决定：Task 寄生于 Session

借鉴 antumi「任务的聊天就是会话列表里的一行」：**Task 不是与 Session 平行的实体，而是 Session 的一种宿主**。一个 Task 打开时，它的对话就是一行普通会话（标题/项目继承 Task），复用现有 `sessions.json` / transcript 管道，不建第二棵树。

### 3.2 DTO（`packages/protocol/src/task/types.ts`）

```ts
export type TaskStatus = "pending" | "planning" | "running" | "review" | "done" | "discarded";

export type Task = {
  id: string;
  sessionId: string;              // 宿主会话，1:1
  projectId: string;
  title: string;
  detail?: string;
  status: TaskStatus;
  workspace?: TaskWorkspace;      // 执行期才有
  plannedAt?: number;
  startedAt?: number;
  review?: TaskReview;
  deps: TaskDependency[];         // 依赖任务的改动从其分支继承
  discardReason?: string;         // 重做时喂给新任务
};

export type TaskDependency = { taskId: string; branch?: string };

export type TaskWorkspace = {
  kind: "worktree" | "inplace";
  dir: string;                    // worktree 绝对路径
  branch: string;                 // 命名沿用 antumi：<prefix>/<taskShortId>
  baseSha: string;                // 起点，TaskChange 以此为界
  repos: Array<{ projectId: string; dir: string; branch: string; readOnly?: boolean }>;
};

export type TaskChange = {
  commits: number;
  dirtyFiles: number;
  diffStat: Array<{ path: string; additions: number; deletions: number }>;
};

export type TaskReview = {
  verdict: "accept" | "revise" | "redo";   // 接着改→running（worktree 删了重建）；重做→新建继承任务
  note?: string;
};

export type DelegationDelivery = {        // 小队成员结果回传的稳定引用（v0.8 并发安全的地基）
  callId: string;
  fromBotId: string;
  ref: string;                            // 去重键，先持久化再投递
  summary: string;
};

/** 定时目标：Task/会话的启动配置同源，v0.7 只定义。 */
export type ScheduledTarget =
  | { kind: "task-start"; taskId: string }
  | { kind: "session-send"; sessionId: string; message: string }
  | { kind: "engine-resume"; engine: EngineId; account?: string };  // v0.8 自动换号预留
```

### 3.3 状态流转单点规则

`checkMove(task, from, to)` / `checkStart(task, now)` 集中在 protocol，UI 与 harness 都调用它，禁止各自重写。初版规则沿用 antumi 语义：依赖必须全部 `done`（`review` 不算）；`discarded` 不可达 `done`；重做 = 旧任务 `discarded` + 新任务继承 title/detail/deps（依赖旧任务的改挂新任务）。

---

## 4. M2-A 账号目录注入模型

### 4.1 存储与布局

```
~/.botmaestro/agent-accounts/<engine>/<accountId>/
  ├─ 共享软链 → 本机账号对应目录（sessions/history 等只留一份，跨账号可续接同一 session）
  └─ 各账号自有文件（auth.json / credentials）
settings.json 只记：{ accounts: [{ id, engine, label, isDefault }] }   // 不存任何凭据
```

- **本机账号**（id=`default`）不注入任何变量、不可删；其余账号启动时注入 `CLAUDE_CONFIG_DIR` / `CODEX_HOME` / `CODEBUDDY_CONFIG_DIR`（经 M1 的 `ProcSpec.env`）。
- **软链清单按引擎声明**在 driver descriptor（`accountSharedLinks: string[]`），harness 通用执行，不为引擎写 if-else。
- 登录走现有 `botmaestro doctor` 同款子进程方案，在账号 env 下跑 `codex login` 等，结束后读登录状态。
- 已知坑（antumi 实测记录，抄作业）：Claude 2.1+ 在 macOS 钥匙串按 `CLAUDE_CONFIG_DIR` 原文哈希命名凭据项，路径写法必须逐字节一致；Codex 的 sqlite `-wal/-shm` 不参与软链。

### 4.2 SPI 与数据流

`AgentUsage.account` 落地；`usage()` 探测时按账号分别注入 env 再请求官方用量接口，聚合为多账号 `AgentUsage[]`。UI 建议排序直接用 M1 的 `rankAgents`（按账号粒度）。

**v0.7 边界**：撞限额只提示不自动切换。自动换号（`ScheduledTarget.engine-resume` + 「续跑前先停旧账号阶段」两步）进 v0.8，前置条件：实测四引擎跨配置目录恢复同一 session 的兼容性。

---

## 5. M2-B 手机端访问控制分层（sealed-box 不动）

| 层 | 设计 |
|----|------|
| 设备表 | `~/.botmaestro/mobile/devices.json`：deviceId、label、perm: `"view" \| "operate"`、pairedAt。配对时默认 `view`，升级 `operate` 需电脑端确认 |
| 方法白名单 | protocol 新增 `MOBILE_METHODS: Set<RpcName>` 与 `MOBILE_NOTIFICATIONS`；**新增端点默认不在白名单**，显式加入才对手机可见 |
| 执行点 | Harness 的 relay 入口在路由分发前统一校验：非白名单方法或 `view` 档调写方法 → `mobile.denied` 错误信封（沿用 sealed-box 信封格式，正文为错误码） |
| 不变的 | 加密算法、配对码流程、水位补发、AAD 绑定全部不动 |

「查看」档允许：读会话/transcript/用量/任务状态。「操作」档额外允许：发消息、中断、审批裁决、新建会话（保持现 PRD 约定：手机不可编辑 Bot/小队/项目）。

---

## 6. M3-A 真实 daemon 拆分（依赖 M1-B 接口）

### 6.1 拓扑

```
desktop / web UI ── REST+SSE ── harness(core) ── NDJSON over Unix socket/named pipe ── daemon
                                                                          （持有全部 CLI 进程 + 输出环形缓冲）
```

- `packages/daemon`：纯 Node，**不进 Electron**；`DAEMON_PROTOCOL_VERSION` 独立演进（初版 1）。
- 协议方法（初版最小集）：`spawn / list / kill / attach(stream) / replay`。每进程带 `owner: sessionId` 归属。
- **重连对账**：harness 启动后向 daemon 要列表；`owner` 无会话认领且不在启动途中的进程 → kill（防孤儿）；活着的接回并先 `replay` 再续流。
- **发送可靠性**：`chat-service` 发送改三段式——落盘 `out`（含 ref）→ daemon 写 stdin → 回执 `receipt` 追加；仅明确 `session-not-found` 记 `undelivered` 允许同 ref 重试，断连不自动重发。
- **软提示**：回合连续 5 分钟无可见进展（助手输出/工具/审批重置计时）发 `turn.stalled` 通知，不自动停止。

### 6.2 打包

daemon 用 esbuild 单文件 bundle（复用 harness bundle.mjs 的 banner 垫片方案）；desktop `extraResources` 增加 daemon 产物；daemon 崩溃由 harness 按会话重建进程并走对账。

---

## 7. M3-B steering：三级退化

| 级别 | 能力 | 实现 |
|------|------|------|
| L1 真插话 | `capabilities.steer === true` 的引擎 | 严格消息：确认回合在跑才写出，不排队不新开回合；引擎拒绝则记 `steer-refused:<ref>`，**不降级重试**。完成判定加 unsettled 窗口：插话写出后 ≤30s 未答复、或答复回合结束 ≤3s 内均视为仍在工作 |
| L2 打断并发送 | 所有引擎 | `interrupt` 后等待回合结束**且**进程退出（上限 20s），再按常规路径发送；超时降级为普通中断 + 提示 |
| L3 普通中断 | 现状 | 不变 |

- L1 引擎路线：Codex 优先（`turn/steer` 带 `expectedTurnId`，回合已换即拒）；ACP 系引擎探测 `_meta.steering.supported`，方言各自适配；**Cursor 不声明 steer**，走 L2。
- 插话入口在 turn-manager：`steer(sessionId, text)` → 校验 `capabilities.steer` + 回合活跃 → driver 新增可选 `steer(turnId, text)`。

## 8. M3-C 定时任务与用量页

- 调度器在 harness（`services/scheduler-service.ts`）：读 `schedules.json`，到点按 `ScheduledTarget` 构造一次普通发送/任务启动；无人值守运行的会话权限沿用该会话当前模式，UI 在创建时明确提示。
- 用量页：读 `GET /engines/usage`，`windowPace` + `agentAdvice` 渲染节奏与建议；数据过时（> QUOTA_STALE_MS）标灰不参与建议。
- 非目标：cron 表达式、Webhook、失败重试队列。

---

## 9. 实施顺序与依赖

| 阶段 | 交付 | 依赖 | 门禁 |
|------|------|------|------|
| M1（P0） | quota 协议+移植算法、ProcessHost 平移、Task DTO 冻结 | 无 | protocol 单测 + m4 行为等价 |
| M2（P1） | 账号管理、按账号用量、手机访问控制 | M1 的 ProcessHost/Capabilities | m5 增加凭据检查项；手机权限手测 |
| M3（P2） | daemon 拆分、steering 三级、看板/定时/用量页 | M1-B、M2-A | 新增 m6 门禁：对账一致性 + undelivered 状态机单测 |

## 10. 风险与待实测

| 风险 | 缓解 |
|------|------|
| Codex 用量接口未认证/字段变动 | driver 侧容错：解析失败返回 `null`，UI 显示「未知」而非报错 |
| 跨配置目录恢复 session 被拒（Claude 思考签名、Codex 加密推理） | M2 只做人工切换；若实测被拒，v0.8 换号改走「移交」路径（antumi 同款预案） |
| daemon 拆分后与 desktop 打包矩阵（mac/win）组合爆炸 | daemon 协议版本独立 + 对账幂等，桌面端仅负责拉起 |
| steer 的 unsettled 窗口误判（引擎读消息时机不确定） | 阈值做成 protocol 常量，按引擎实测调整；Cursor 等不声明 steer 的引擎不进此路径 |
| Task DTO 过早冻结限制 v0.8 委派设计 | DTO 评审时邀请小队/委派两端一起过；DelegationDelivery 已预留 ref 去重键 |
