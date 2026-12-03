# GAP v0.8：韧性 · 任务化 · 委派调度 · 账号额度（差距盘点与任务拆解）

| 字段 | 内容 |
|------|------|
| 版本 | v0.8 前置差距盘点（基于 v0.7 已推送代码，提交链 9c5fb5f→e2ba435） |
| 日期 | 2026-12-03 |
| 依据 | 用户确认的四优先级实施顺序 + 代码现状逐文件核对 |
| 方法 | 逐优先级 × 子项对照代码，全部结论附文件路径与行号级证据 |
| 范围 | 只盘点与拆解，不写业务代码 |

---

## 0. 先行事实修正（对照任务下发时的两个假设）

盘点中发现两条「已完成进度」之外的现状，影响后续拆解口径：

1. **TaskService 已存在，不是「DTO 冻结但服务层不存在」**：`packages/harness/src/services/task-service.ts`（240 行）已实现 tasks.json 持久化、create/move/start/review/discard/redo 依赖校验、worktree 创建；REST `packages/harness/src/http/routes/tasks.ts` 完整（/tasks CRUD + moves + start + review + discard + /schedules）；UI `packages/ui/src/components/TaskBoardModal.tsx` 存在；定时 task-start 已接（scheduler-service.ts:147-150）。真正的差距在「执行绑定与生命周期联动」（见 §3-C）。
2. **steering 三级退化已实现（M3-3/M3-4，提交 2d45282/58f7d4e）**：`chat-service.ts:103-162` 完整三级——L1 真插话（capabilities.steer + driver.steer，拒绝记 `steer-refused` 不降级）、L2 打断并发送（interrupt→waitTurnEnd 20s→发送）、L3 中断；unsettled 窗口在 `turn-manager.ts:127-140`（markSteered + STEER_SETTLE_GRACE_MS 延迟释放）；HTTP `/steer` 路由存在；codex driver 已接通。测试 `steer-flow.test.ts`、`steer-window.test.ts`。**尚未覆盖的**只有小队成员回合内的插话（team 会话 steer 只走 L2 且 abort 整个编排线程，chat-service.ts:149-151）。

---

## 1. 差距总表

图例：✅ 已覆盖｜🟡 部分完成｜❌ 未开始

### 第一优先：进程与状态韧性

| # | 子项 | 状态 | 证据 |
|---|------|------|------|
| R1 | Agent 进程拆独立 daemon | ✅ | `packages/daemon/src/server.ts`（DaemonServer，NDJSON over Unix socket，OutputRing 1MiB，退出缓冲保留 RETAIN_MS=5min）；`packages/protocol/src/daemon/types.ts:12`（DAEMON_PROTOCOL_VERSION=1，方法 spawn/list/kill/replay/stdin）；`packages/drivers/core/src/process-host.ts`（InProcessHost/DaemonProcessHost 同接口）；`driver-host.ts:46-48`（BOTMAESTRO_DAEMON_SOCKET 切换） |
| R2 | 重连对账 + 输出重放去重（daemon↔harness） | ✅ | `packages/harness/src/services/daemon-reconcile.ts:6-23`（纯函数：owner 无认领→kill 防孤儿）；`app-context.ts:207-220`（启动对账）；`drivers/core/src/daemon-client.ts:148-150`（stream 帧按 seq 去重）、`daemon-client.ts:262-284`（重连后先 replay 缺口再续流） |
| R3 | 发送可靠性（outbox 三段式） | ✅ | `chat-service.ts:49-88`（out→receipt→undelivered/pending 状态机 + retryUndelivered 仅 undelivered 可重试）；`persistence/outbox-store.ts`；`http/routes/undelivered.ts` |
| R4 | turn.stalled 软提示 | ✅ | `runtime/stall-watch.ts`（5min 无进展通知一次，助手输出/工具/审批重置计时）；`app-context.ts:221` 启动 |
| R5 | **审批状态持久化与重启恢复** | ❌ | `runtime/permission-broker.ts:21`（`pending` 是纯内存 Map）；broker 落盘的只有审计文件 `dataDir/approvals/*.json`（permission-broker.ts:106-118），**从不读回**；harness 重启后 transcript 里的 `approval.required` 事件无人 re-track，`resolve()` 直接 404（permission-broker.ts:60-63）；超时 timer 随进程消失——重启后 pending 审批既不能裁决也不会超时拒绝，回合永久悬挂 |
| R6 | **正在运行轮次的重启恢复** | 🟡 | daemon 层进程存活 + replay 续流已覆盖（R2）；但 harness 层：重启后 `TurnManager.activeByThread` 为空，没有「按 owner 认领存活进程→重建 ActiveTurn 槽位→继续等待 turn.completed」的步骤（daemon-reconcile.ts:30-48 只 kill/keep，不回挂）；后果：`getActive/interruptTurn/steer` 全部失效，turn.completed 到达时 releaseIfTerminal 找不到槽位（无害但失控） |
| R7 | **排队轮次（会话级队列）** | ❌ | `turn-manager.ts:33-38`：THREAD_BUSY（409）/ TOO_MANY_TURNS（429）直接拒绝，无排队、无持久化；UI 端只能人工重发 |
| R8 | 按 session/turn 的事件重放与去重 | 🟡 | 本地 SSE：`http/routes/sessions.ts:54-74`（`?since=` 读 transcript 重放 + sseId 单调）；`event-hub.ts:54-70`（seq 从 transcript hydrate，重启后不重号）；relay 水位补发（v0.6 既有）。缺口：无事件幂等键/语义级去重（如断连期间 approval.required 与重放流重叠时客户端侧依赖 sseId 自行处理，协议层没有 `dedupKey`）；TeamOrchestrator 的 `readTurnEnd/readTurnText`（team-orchestrator.ts:273-307）每次全量 `readAll` 扫描 NDJSON，O(文件大小)，无按 turn 索引 |

### 第二优先：任务化

| # | 子项 | 状态 | 证据 |
|---|------|------|------|
| T1 | Task DTO 冻结 + 状态机单点规则 | ✅ | `packages/protocol/src/task/types.ts`（Task/TaskDependency/TaskWorkspace/TaskChange/TaskReview/DelegationDelivery/ScheduledTarget + ALLOWED_MOVES:74-81 + checkMove/checkDepsDone/checkStart/deriveRedoTask）；`types.test.ts` |
| T2 | TaskService 基础 CRUD/流转/评审/重做 | ✅ | `services/task-service.ts`（tasks.json 原子写 63-74、create 寄生会话 90-115、review 三选一 183-217、redo 继承 205-216）；REST/UI/定时已接（见 §0） |
| T3 | **setup/check 两阶段** | ❌ | `task-service.ts:140-152`：start() 一步到位建 worktree + running；`planning` 状态只是流转标签（types.ts:74-81），无任何服务逻辑——没有「准备阶段（建 worktree/继承依赖分支/预检）」与「检查阶段（预检通过才 running）」的分离 |
| T4 | **Task 绑定 Project/worktree 且执行真正落在 worktree** | 🟡 | DTO 层已绑定（task-service.ts:155-180 建 worktree、记 baseSha/branch）；**但执行脱节**：回合 cwd 取 `session.cwd ?? project.cwd ?? bot.cwd`（`domain/turn-context.ts:38,82,123,164`），TaskService.start 不写 session.cwd、不向 turn ctx 注入 workspace.dir——Bot 的回合仍在主仓库目录干活，worktree 只是登记簿 |
| T5 | 任务状态机与回合生命周期分离/联动 | ❌ | 无任何回合结束→running→review 的钩子；`TaskChange`（commits/diffStat）字段冻结但**从未计算**（全仓 grep 无写入点）；review verdict=accept 只 move done（task-service.ts:190-193），无 merge、无 worktree 清理（目录残留） |
| T6 | Task 与 Session 解耦边界 | 🟡 | 寄生关系已按设计（1:1 宿主会话）；但 SessionMeta 无 task 标记字段——宿主会话在会话列表里与普通聊天无法区分，可被当普通会话删除/改 targetId 而任务无感知；「不再用普通聊天会话承载所有任务行为」所需的会话侧身份识别缺失 |

### 第三优先：委派调度

| # | 子项 | 状态 | 证据 |
|---|------|------|------|
| D1 | TeamOrchestrator 基本编排（队长分派→成员串行→汇总） | ✅ | `runtime/team-orchestrator.ts`（parseAssignmentsFromCaptainText → 成员依次 startTurn → 队长汇总）；测试 `team-flow.test.ts` |
| D2 | steering 三级退化（Bot 会话） | ✅ | 见 §0 事实修正 2 |
| D3 | 成员插话协议（成员回合内 steering） | ❌ | `chat-service.ts:148-151`：team 会话 steer 只走 L2 且 `orchestrator.abortThread`——打断的是整个编排线程而非某个成员；成员回合内无插话通道 |
| D4 | **编排状态持久化** | ❌ | `team-orchestrator.ts:22`（abortByThread 内存 Map）；成员派发循环是 await 链（:112-185），harness 重启即丢，中断的编排无法恢复；无排队、无续跑 |
| D5 | DelegationDelivery 持久化-投递-去重管线 | ❌ | DTO 冻结（task/types.ts:57-63）但全仓无使用点；成员结果回传目前只经 `readTurnText` 内存字符串（team-orchestrator.ts:170），无 ref 落盘、无去重 |
| D6 | 按工作目录与并发槽位调度 | ❌ | 成员 for-await 串行（:112），无并发槽位、无 writableRoots/scope 注册表（PRD v0.7 明确列为非目标，进 v0.8 需解禁确认） |
| D7 | 失败续跑 | ❌ | 成员失败只 note 一次并 continue（:154-167），无重试/续跑策略 |

### 第四优先：账号和额度

| # | 子项 | 状态 | 证据 |
|---|------|------|------|
| A1 | Account/Quota 数据模型 + 节奏算法 | ✅ | `protocol/src/quota/types.ts`、`quota/pace.ts`（225 行移植，antumi fixture 单测 `pace.test.ts`）；AgentUsage.account 维度（driver-host.ts:171） |
| A2 | 账号 CRUD/login/目录注入 | ✅ | `services/agent-accounts-service.ts`（create 软链+元数据 57-94、login 经 ProcSpec.env 125-132、healthCheck 断链检测 135-154） |
| A3 | 按账号用量 + UI | ✅ | `driver-host.ts:141-203` usageAll 按账号并发探测（单账号失败不拖累）；`app-context.ts:172-181` accountTargetsProvider 注入；UI `UsageSection/AgentAccountsSection/MobileDevicesSection` |
| A4 | **账号轮换（自动换号）** | ❌ | `ScheduledTarget.engine-resume` 只定义不执行（`scheduler-service.ts:151`）；PRD-v0.7 §5 明确「自动换号续跑」为非目标（进 v0.8 的前置是实测跨配置目录恢复同一 session 兼容性）——**是否解禁需用户确认** |
| A5 | **额度恢复 / 任务预约** | ❌ | rankAgents/recommendAgent 只做建议排序（只提示不代操作，pace.ts 语义）；无「撞限额检测→切账号→同 session 续跑」链路；Task 无 account 字段，无「任务预约某账号/等额度窗口重置」 |
| A6 | **失败原因与可见的切号记录** | ❌ | 无切号事件类型（protocol/events.ts 无 account.switched 类事件）、无审计存储 |

---

## 2. 新任务列表（M 系列，按依赖排序）

> 每个任务内聚一个模块的全部相关文件；验收标准均含测试。M5 依赖 M4 的产物但无硬阻塞（见依赖图）。

### M4-1 韧性：重启状态恢复（审批 / 运行轮次 / 排队轮次）——P0，规模 L

**目标**：harness 重启后，等待审批、正在运行、排队轮次三类状态全部可恢复；审批可裁决、可超时；存活 CLI 进程重新挂回 TurnManager。

**涉及文件**：
- `packages/protocol/src/events.ts`（新增 runtime 状态恢复相关事件/类型：pending approvals 恢复、turn 认领）
- `packages/harness/src/persistence/pending-approvals-store.ts`（**新增**：审批 pending JSONL 落盘：approvalId/threadId/turnId/required/deadlineAt）
- `packages/harness/src/runtime/permission-broker.ts`（track 落盘、resolve 删行；load() 重启恢复 pending 并重设超时 timer）
- `packages/harness/src/runtime/turn-manager.ts`（新增 reattach(threadId, turnId)：重建 ActiveTurn 槽位接续 turn.completed 监听；新增 per-session 排队队列：THREAD_BUSY 改为入队，轮次结束自动出队启动队首）
- `packages/harness/src/services/daemon-reconcile.ts`（keep 的进程回传 harness，触发 turn reattach）
- `packages/harness/src/app-context.ts`（启动顺序：broker.load → reconcile → reattach）
- `packages/harness/src/services/chat-service.ts`（sendMessage 遇 THREAD_BUSY 时返回排队受理信息）

**验收**：
- 单测：审批 pending 落盘→模拟重启→resolve 成功；重启后超时 timer 仍生效（假时钟）
- 单测：daemon 保留进程 → reattach 后 getActive/interruptTurn/steer 可用；turn.completed 到达正常释放槽位
- 单测：同会话并发 sendMessage 第二次入队（不再 409），队首轮次结束后自动启动
- 门禁：现有 approval-flow / thread-busy / daemon-reconcile 测试全绿

**依赖**：无（无阻塞起点）

### M4-2 韧性：事件重放去重收敛 + turn 级 transcript 索引——P1，规模 M

**目标**：事件重放具备幂等键，编排器不再全量扫描 transcript。

**涉及文件**：
- `packages/protocol/src/events.ts`（RuntimeEvent 增加可选 `dedupKey`；定义组合规则 `dedupKeyOf(threadId, turnId, type, seq)` 纯函数 + 单测）
- `packages/harness/src/persistence/transcript-store.ts`（新增 readTurnEvents(threadId, turnId)：流式扫描 + 内存 LRU 索引 threadId→turnId→行号区间）
- `packages/harness/src/events/event-hub.ts`（publish 时附加 dedupKey；订阅侧去重辅助）
- `packages/harness/src/runtime/team-orchestrator.ts`（readTurnEnd/readTurnText 改走 readTurnEvents）
- `packages/ui/src/hooks`（SSE 重连时按 dedupKey 去重的公共工具，若 hooks 有对应文件则同任务落）

**验收**：单测——同一事件重复投递经 dedupKey 只计一次；长 transcript（1 万行）readTurnEvents 不再全量 readAll；现有 transcript-history / message-flow 测试全绿。

**依赖**：无（与 M4-1 并行）

### M5-1 任务化：setup/check 两阶段 + worktree 真绑定 + 会话解耦标记——P0，规模 L

**目标**：从「DTO+登记簿」升级为「任务驱动执行」：回合真正跑在 worktree；任务状态机与回合生命周期联动；TaskChange 计算；accept 合并与清理。

**涉及文件**：
- `packages/protocol/src/task/types.ts`（新增：`setup/check` 两阶段相关字段——`setupState?: "none"|"prepared"|"checked"`、TaskChange 计算入口类型；checkMove 规则按需微调（评审后冻结，标注版本））
- `packages/harness/src/services/task-service.ts`（拆 start→setup()（建 worktree/继承依赖分支/写 session.cwd）→check()（预检：worktree 存在、baseSha 有效、依赖 done）→running；新增 computeChange(taskId)（git rev-list/diff --numstat 相对 baseSha）；accept 时 merge --no-ff + worktree remove；revise 重建 worktree）
- `packages/harness/src/domain/turn-context.ts`（buildBotSessionTurnContext 优先取 task workspace.dir 作为 cwd 的注入点：session 关联任务且 workspace 存在时 cwd=workspace.dir）
- `packages/harness/src/services/chat-service.ts`（dispatch 前：宿主会话状态为 running 的任务在 turn.completed 后自动 move→review；挂 task-turn 钩子）
- `packages/harness/src/domain/registry.ts` + `packages/harness/src/services/session-service.ts`（SessionMeta 增加 `taskHostOf?: string` 双向标记；会话删除/改 target 时校验任务宿主身份）
- `packages/harness/src/http/routes/tasks.ts`（/setup /check 端点；/review accept 返回 merge 结果）
- `packages/ui/src/components/TaskBoardModal.tsx`（看板显示 setupState 与 diffStat）

**验收**：
- 单测（git 临时仓库 fixture）：setup 后回合 ctx.cwd == workspace.dir；check 失败（baseSha 失效）拒绝 running；computeChange 统计与手造 commit 数一致；accept 后主分支含 merge commit 且 worktree 目录被清理；redo 继承 deps 正确（沿用 types.test 语义）
- 单测：宿主会话删除被拒（taskHostOf 校验）
- 现有 m6-gate / teams-crud 测试全绿

**依赖**：无硬依赖（建议在 M4-1 后做，turn.completed 钩子受益于轮次恢复）

### M6-1 委派调度：编排持久化 + DelegationDelivery 管线 + 槽位调度 + 成员插话——P0，规模 L

**目标**：小队编排可恢复、可排队、可续跑；成员结果先落盘再投递；按工作目录与并发槽位调度；成员回合可插话。

**涉及文件**：
- `packages/protocol/src/assignments.ts`（编排状态序列化类型：OrchestrationState{threadId, phase, currentAssignment, outcomes}）
- `packages/harness/src/persistence/delegation-store.ts`（**新增**：DelegationDelivery JSONL 落盘（ref 去重键）+ 编排状态持久化）
- `packages/harness/src/runtime/team-orchestrator.ts`（编排循环改状态机驱动：每步落盘→崩溃后 load 恢复→从当前 assignment 续跑；成员失败可配置重试 N 次；成员结果经 delegation-store 落盘后投递队长汇总）
- `packages/harness/src/runtime/turn-manager.ts`（全局/每团队并发槽位配置化：maxGlobalActiveTurns 之外增加 per-team 槽位；按成员 cwd 分组排队）
- `packages/harness/src/services/chat-service.ts`（team steer 改为定向成员插话：L1 优先对当前成员回合，L2 仅中断该成员而非 abortThread 全局）
- `packages/harness/src/domain/registry.ts`（Bot 增加可选 workingDir/scope，供槽位分组与写目录登记——writableRoots 第一版）
- `packages/harness/test/team-orchestrator-resume.test.ts`（**新增**）

**验收**：
- 单测：编排进行中模拟重启 → load 后从断点 assignment 续跑，outcomes 不重复（ref 去重生效）
- 单测：3 成员 + 槽位=2 → 并发度不超过 2，同 cwd 成员串行
- 单测：成员回合 steer L1 成功不中断编排；L2 只中断该成员，下一 assignment 正常
- 现有 team-flow 测试全绿

**依赖**：M4-1（轮次恢复/排队是编排续跑的底座）；建议在 M5-1 后（DelegationDelivery 与任务承接衔接）

### M7-1 账号额度：额度感知轮换 + 任务预约 + 切号记录——P1，规模 M（⚠️ 前置：自动换号解禁确认）

**目标**：撞限额时按建议自动/半自动切账号续跑；任务可预约账号与时间窗；切号全程可见。

**涉及文件**：
- `packages/protocol/src/quota/types.ts`（QuotaState 判定入口 + AccountSwitchRecord DTO）
- `packages/protocol/src/events.ts`（`account.switched` / `account.exhausted` 事件类型）
- `packages/harness/src/services/agent-accounts-service.ts`（新增：pickCandidate(engine)（复用 protocol rankAgents，返回有余量账号）；switchRecord 落盘 `dataDir/account-switches.jsonl`）
- `packages/harness/src/runtime/driver-host.ts`（usage 快照里标 exhausted 账号；暴露 onAccountExhausted 回调）
- `packages/harness/src/services/scheduler-service.ts`（engine-resume target 落地：按 ScheduledTarget 构造「停旧账号阶段→新账号 env 重启会话」两步；Task 增加预约账号字段时联动 tasks.start）
- `packages/harness/src/services/task-service.ts`（Task 可选 `accountReservation?: {engine, accountId, notBefore}`）
- `packages/harness/src/http/routes/agent-accounts.ts` + `packages/ui/src/components/UsageSection.tsx`（切号记录列表 + 建议切号提示）

**验收**：
- 单测：主账号窗口 exhausted → pickCandidate 返回 rankAgents 首名；switchRecord 追加含原因（quota-exhausted/手动）
- 单测：engine-resume 定时触发后旧账号阶段被停、新账号 env 注入正确（复用 agent-accounts.test 的 envFor 断言模式）
- 单测：任务预约 notBefore 未到时 start 被拒并提示重置时间

**依赖**：M4-1（续跑依赖轮次恢复能力）；**用户确认解禁**（见 §4-待确认 1）

---

## 3. 依赖图与建议实现顺序

```mermaid
graph TD
    M41["M4-1 重启状态恢复<br/>(审批/运行轮次/排队) P0·L"]
    M42["M4-2 事件去重+transcript索引<br/>P1·M"]
    M51["M5-1 任务化<br/>(setup/check+worktree绑定+生命周期) P0·L"]
    M61["M6-1 委派调度<br/>(持久化+Delivery+槽位+成员插话) P0·L"]
    M71["M7-1 账号额度<br/>(轮换+预约+切号记录) P1·M"]

    M41 --> M61
    M51 --> M61
    M41 --> M71
    M51 -.建议先行.-> M51
```

**建议实现顺序**（标 ★ 为无阻塞起点，可立即开工）：

1. ★ **M4-1**（第一优先核心，其余任务的底座）
2. ★ **M4-2**（与 M4-1 并行，独立无交集）
3. ★ **M5-1**（第二优先；不依赖 M4-1 可先行，但 turn.completed 联动钩子在 M4-1 落地后更稳）
4. **M6-1**（M4-1 + M5-1 完成后开工；委派承接任务化产物）
5. **M7-1**（M4-1 后即可；实际排期等自动换号解禁确认）

---

## 4. 风险与待用户确认事项

| # | 事项 | 说明与建议 |
|---|------|-----------|
| 1 | **自动换号是否解禁** | PRD-v0.7 §5 将「自动换号续跑」列为非目标，前置条件「实测四引擎跨配置目录恢复同一 session 兼容性」尚未实测。M7-1 若解禁，需先做一次兼容性实测（Claude 思考签名 / Codex 加密推理可能拒绝跨账号恢复；被拒则退回 antumi 同款「移交」路径）。**建议**：解禁但分两步——先实测，兼容才做自动；不兼容改「建议切号 + 一键续跑」。 |
| 2 | **Task 与 Session 解耦的兼容策略** | 已有 tasks.json + 寄生会话数据；M5-1 给 SessionMeta 加 `taskHostOf` 属破坏性 schema 变更，需要 sessions.json v0.6→v0.8 迁移（沿用 migrate-v06.ts 模式）。旧数据无标记的字段回填策略：加载时按 tasks.sessionId 反查补写。**待确认**：宿主会话是否允许普通聊天（现设计允许，寄生即普通会话）；若要求隔离，删除/改名的校验范围要扩大。 |
| 3 | **checkMove 规则冻结后的微调** | M5-1 引入 setup/check 后 `planning→running` 的语义变化（setup 完成才算可 check）；protocol/types.ts 是「冻结」状态，微调需明确记版本，UI 与 harness 同步。 |
| 4 | **writableRoots/scope 解禁** | PRD-v0.7 §5 将「委派并发安全」列为非目标；M6-1 的按工作目录调度需要 Bot 级 workingDir/scope 登记。建议第一版只做「登记 + 分组排队」，写冲突强制校验后置。 |
| 5 | **排队轮次的持久化深度** | M4-1 的会话级排队如果只做内存队列，harness 崩溃丢队列；持久化排队引入「重启后是否自动发消息」的副作用风险。**建议**：第一版内存队列 + 文档明示；持久化排队随 M6-1 编排持久化一起做。 |
| 6 | **transcript 无限增长** | R8 盘点发现 transcript 无 compaction/轮转；M4-2 的索引缓解读放大但不解决磁盘增长，需在 v0.8 或 v0.9 立项轮转策略（与 sync 管道有耦合）。 |

---

## 5. 不照搬 antumi 的边界重申

1. **Apache-2.0 署名**：quota-pace 移植已在 `protocol/src/quota/pace.ts` 注释标注来源与判定阈值原值（10%/110%/25%/1/4）；后续 M6-1 若参考其调度槽位实现，同样只借鉴语义、注释署名，不搬运其 GPL/无许可代码。中文展示文案一律不移植，由 UI 按 `QuotaAdvice.kind` 自行生成（沿 v0.7 约定）。
2. **协议版本差异**：daemon 协议（DAEMON_PROTOCOL_VERSION=1）与 relay 信封独立演进，不引入 antumi 的进程协议；委派/任务状态机的枚举值沿用本仓 ALLOWED_MOVES 语义，不与其看板字段对齐。
3. **桌面私有格式不迁移**：antumi 的会话/任务持久化格式（私有 DB/文件布局）不迁移、不做导入器；BotMaestro 继续 NDJSON transcript + JSON 快照路线，migrate-v06 模式仅向前兼容自家版本。
4. **插件 SDK / Channel Gateway 仍不跟进**（PRD-v0.7 观望项维持）；GitHub/聊天平台来源、远程 SSH、第三方插件生态按用户指示后置，本轮不拆任务。
