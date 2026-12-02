# PRD v0.7 增量：额度·任务模型·进程宿主（对标 antumi）

| 字段 | 内容 |
|------|------|
| 版本 | v0.7 增量提案（基于 v0.6 已落地的项目/会话模型与远程指挥） |
| 日期 | 2026-12-02 |
| 状态 | 提案。技术方案见 [TECH-v0.7-quota-task-host.md](./TECH-v0.7-quota-task-host.md) |
| 对标 | [flyhero/antumi](https://github.com/flyhero/antumi)（372 星，同赛道成熟产品；依据其 docs/ARCHITECTURE.md 全文） |
| 范围 | protocol 层先行：额度协议、任务模型、进程宿主接口 → 账号与访问控制 → daemon/steering/定时 |

---

## 1. 背景与依据

BotMaestro v0.6 已具备：多引擎会话（Codex/Cursor/CodeBuddy/dsh）、项目/会话、小队、手机远程指挥（加密 relay）。对标 antumi 后确认三个差距是真实需求且已被市场验证（372 星）：

1. **额度不可见**：用户同时持有多个 CLI 订阅账号，不知道哪个还能用、什么时候重置；撞限额只会任务失败。
2. **任务无隔离**：多个 Bot 改同一个工作目录，写入互相冲突；"派活"没有独立的分支/验收闭环。
3. **进程边界**：CLI 子进程挂在 Harness 生命周期下，Harness/桌面端重启即断，与"手机远程指挥、家里电脑干活"的叙事冲突。

## 2. 版本目标

| 编号 | 目标 | 验收口径 |
|------|------|----------|
| Q1 | 额度看得见 | UI 能显示每个引擎（未来每账号）的用量窗口百分比、重置时间与节奏建议；数据来自 driver 只读探测，不发任何写请求 |
| Q2 | 协议先行 | 用量/账号/额度建议的全部类型与纯算法落在 `packages/protocol`，无 IO、无引擎依赖，可独立单测 |
| T1 | 任务模型定型 | Task / TaskDependency / TaskWorkspace / TaskChange / TaskReview / DelegationDelivery 六个 DTO 在 protocol 冻结；明确"Task 寄生于 Session"的建模关系，不新增平行实体 |
| T2 | 定时目标预留 | ScheduledTarget 与 Task 启动配置同源，v0.7 只定义不实现调度 |
| PH1 | 进程宿主接口 | DriverHost 的子进程生命周期收敛到 `ProcessHost` 接口；Harness 进程内实现与未来 daemon 实现可互换，本期行为不变 |
| A1 | 账号可管理 | 设置页可增删引擎账号（Claude/Codex 等支持多配置目录的引擎），Key/凭据不入 settings.json |
| A2 | 用量按账号 | 引擎支持时按账号探测用量；不支持时按引擎聚合，UI 不出现空账号 |
| MOB1 | 手机权限分档 | 手机设备分「查看 / 操作」两档；查看档不能发消息、中断、裁决审批 |
| MOB2 | 方法白名单 | 手机可调用的 RPC 按协议白名单收敛，新增端点默认对手机不可见 |
| S1 | 打断并发送 | 任意引擎在生成中均可"打断并发送"：打断等回合真正结束（进程退出）后再送出新消息，最多等待 20s |
| S2 | 真插话（能力声明制） | 引擎 descriptor 声明支持 steering 时，生成中可插话；不声明则 UI 自动退回「打断并发送」 |
| D1 | 任务并行看板 | （P2）任务卡片：未执行/执行中/待验收/已完成；待验收展示分支 diff 概要 |

## 3. 分期与优先级

### M1（P0）协议地基——只加类型与纯函数，不改行为

| 需求 | 说明 |
|------|------|
| Q1/Q2 额度协议 | `UsageWindow`、`AgentUsage`、额度节奏纯算法（外推、建议、排序）进入 protocol；驱动 SPI 增加可选 `usage()`，v0.7 仅 codex driver 接入真实探测作样板 |
| PH1 ProcessHost | 从 `driver-host.ts` 抽出进程生命周期接口（spawn / attach / list / kill / output replay）；现有实现平移，REST/SSE 行为零变化 |
| T1/T2 任务 DTO | 六 DTO + ScheduledTarget 冻结；评审通过前不进 Session 层实现 |

### M2（P1）账号与安全

| 需求 | 说明 |
|------|------|
| A1 账号管理 | 每账号一个独立配置目录（如 `CLAUDE_CONFIG_DIR` / `CODEX_HOME` 注入），不改用户全局 CLI 配置；本机账号不可删 |
| A2 按账号用量 | `AgentUsage.account` 维度落地；配额建议按账号排序展示 |
| MOB1/MOB2 手机访问控制 | 设备表 + 权限档 + 方法白名单；现有 sealed-box 加密与配对流程不变 |

### M3（P2）执行体验

| 需求 | 说明 |
|------|------|
| S1/S2 插话与打断 | 三级退化：真插话（声明制）→「打断并发送」→ 普通中断 |
| D1 任务看板 | worktree 创建/验收流的第一版；验收三选一（接受 / 接着改 / 重做继承新任务） |
| 定时与用量页 | 定时任务基于 ScheduledTarget；用量统计页读 M1 的 DTO |

### 观望（不排期）

- Channel Gateway（Slack/飞书/钉钉接入）：需求被验证后再进，架构预案见 TECH §8。
- 插件 SDK：antumi 的 SDK 绑定其任务来源生态，独立价值有限，暂不跟进。

## 4. 用户故事

| 场景 | 故事 | 依赖 |
|------|------|------|
| 下班前派活 | 派 3 个任务给不同 Bot，关掉笔记本盖回家；手机上看任务进行中，Harness 重启后任务还在跑 | PH1/D1（daemon 实装在 M3 后） |
| 额度焦虑 | 周五晚打开面板，看到「Codex 主账号 5h 窗口预计 22:40 用完，建议把轻活交给 CodeBuddy」 | Q1/Q2 |
| 账号切换 | 主账号撞限额，自动在备账号上续跑同一会话（v0.8 前先人工切换，UI 给出建议） | A1/A2 |
| 家人借用电脑 | 手机只给「查看」权限，能看进展不能替我批审批 | MOB1 |
| 改口 | Bot 跑偏了，生成中直接插一句"只改 tests 目录" | S2 |

## 5. 非目标（v0.7 明确不做）

- 自动换号续跑（撞限额自动切账号）：M2 只做"看得见 + 建议"，自动化进 v0.8，前提是先实测跨账号恢复同一 session 的兼容性
- worktree 实装与 PR 集成（M3 仅看板 + 分支概要）
- Noise 协议替换 sealed-box：威胁模型相同，uni-app 端无 Noise 栈，重写成本不成比例
- 服务商（第三方编程套餐）接入：待额度/账号落地后单独立项
- 委派并发安全（writableRoots/scope）：依赖 T1 DTO 落地后的会话写入注册表，进 v0.8
- Linux 桌面版、甘特图、看板工作流之外的工单功能

## 6. 验收与门禁

- M1 合入标准：protocol 新增类型全量单测（含移植的节奏算法，用 antumi 文档中的判定样例做 fixture）；`pnpm typecheck` / `pnpm test` 全绿；driver-host 行为等价由现有 m4 门禁保证
- M2 合入标准：账号凭据不出数据目录（沿用密钥不落 settings.json 约定，m5:gate 增加检查项）；手机端「查看」档对写方法返回权限错误
- M3 合入标准：「打断并发送」在四引擎手测通过；看板状态流转规则集中在 protocol 单点函数
