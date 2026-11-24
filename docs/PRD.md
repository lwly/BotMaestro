# BotMaestro 产品需求文档 PRD

| 字段 | 内容 |
|------|------|
| 版本 | v0.5 |
| 日期 | 2026-11-22 |
| 状态 | 草案 · 对齐原型 `prototype/index.html` · 含 Harness 服务端 |
| 平台 | Web（连接本地 Harness）+ Electron（macOS、Windows） |
| 语言 | 简体中文 UI |
| 引擎 | 本地 CLI：Cursor Agent、Codex、CodeBuddy |

---

## 1. 背景与目标

### 1.1 背景

用户希望在桌面上以「聊天应用」形态管理多个 AI Agent，每个 Agent 有独立人格与引擎；**默认数据留在本机**，并支持 **账号登录与可选云端同步**，在多设备间延续 Bot 阵容与会话；对标 OpenMausBot / Grok Bot 的交互形态，但聚焦国内/本机常用的 **Cursor Agent、Codex、CodeBuddy** 三类 CLI。

### 1.2 产品愿景

**像微信一样管一支本地 AI 团队**——左侧是 **Bot 联系人** 与 **小队编组**，中间是对话；用户对小队只需找队长下单，危险操作用卡片审批，底层由本机 Harness 统一拉起 CLI、归一化流式事件。

### 1.3 本期目标（MVP / v1.0）

| 编号 | 目标 | 验收标准 |
|------|------|----------|
| G1 | 多 Bot 并行会话 | 至少 3 个 Bot 可同时存在，切换不丢流式状态 |
| G2 | 三引擎 CLI 驱动 | 各引擎可完成一轮问答；引擎未安装时友好降级 |
| G3 | 审批闭环 | Shell / 写文件类工具请求必须经用户 Allow/Deny |
| G4 | Web + 桌面 | 浏览器连 `127.0.0.1` 与 Electron 共用同一套 UI |
| G5 | 中文体验 | 界面、系统提示、空状态、错误文案为简体中文 |
| G6 | 多频道上下文 | 至少 2 个频道；同一 Bot 在不同频道会话隔离；频道级 cwd / 共享指令生效 |
| G7 | 小队协作 | 多 Bot 组成小队；指定队长；用户只与小队对话，任务由队长接单并协调成员 |
| G8 | 本机服务端 | Harness 在 `127.0.0.1` 提供 REST + SSE；频道/Bot/小队/会话/审批均以服务端为唯一真相源 |

### 1.4 产品目标（v1.x · 账号与同步）

v1.0 MVP（§1.3）不阻塞发版；以下自 **v1.x** 起纳入路线图，与 G1–G8 并列的产品目标。

| 编号 | 目标 | 验收标准 |
|------|------|----------|
| G9 | 多用户账号 | 支持注册 / 登录 / 退出；Bot、频道、小队等 **配置与用户账号绑定**；未登录可使用本机离线模式（与 v1.0 行为兼容） |
| G10 | 云端同步 | 登录后可将 **Workspace 元数据**（频道、Bot、小队、阵容）同步至云端；**会话 transcript** 支持按用户策略同步（全开 / 仅配置 / 关闭）；两台设备登录同账号后阵容一致，历史可按策略拉取 |
| G11 | 同步安全与可控 | 云端存储与传输 **加密**；设置页可 **暂停同步、全量导出、删除云端数据**；引擎执行与审批仍在 **本机 Harness + CLI**，不上传仓库密钥与未授权的本地路径内容 |

**原则**：云端只做 **身份与可同步数据**；Agent turn、Shell/写文件审批、CLI spawn 始终在用户本机完成（除非未来单独立项「远程 VM」）。

### 1.5 非目标（v1.0 不做）

- 云桌面 / 远程 VM（Boat 类）
- Composio 500+ 应用市场
- 语音通话 / TTS
- 定时任务与 Webhook
- Ubuntu Linux 桌面版（仅 mac + Win）
- **G9–G11 的完整实现**（v1.0 仅占位 UI / 架构预留，见 §4.10）
- 公网托管 Harness、远程多人共用同一本地 CLI 实例

---

## 2. 用户与场景

### 2.1 目标用户

- 使用 Cursor / Codex / CodeBuddy 的开发者与小团队
- 需要「多个专岗 Bot」（写代码、审 CR、写文档）且不愿把对话交给纯 SaaS 的人
- 希望把多个 Bot **编成小队**，只对队长提需求、由队长协调交付的 Tech Lead / 小团队

### 2.2 典型场景

| 场景 | 用户故事 | 关键能力 |
|------|----------|----------|
| 结对编程 | 作为开发者，我向「工程 Bot」描述需求，它用 Codex 改仓库内文件 | 工作目录、写文件审批 |
| 方案评审 | 作为 Tech Lead，我让「评审 Bot」用 Cursor Agent 只读分析 PR | 只读模式、频道共享指令 |
| 日常助理 | 作为产品，我向「文档 Bot」用 CodeBuddy 生成 PRD 片段 | 流式输出、复制导出 |
| 危险命令 | 当 Agent 要执行 `rm` 时，我必须在聊天里点「允许」才执行 | Permission Broker |
| 项目与个人分离 | 作为开发者，我在「工作」频道写代码，在「个人」频道学习，互不串话 | 频道 + 独立 Thread |
| 同 Bot 多场景 | 作为 PM，我让「文档官」在工作频道写 PRD、在个人频道写随笔，人格相同、上下文不同 | Bot×频道 Thread |
| 专岗阵容 | 作为 Tech Lead，我为「工作」频道配置工程/评审/文档 Bot，个人频道只留学习 Bot | 频道 Bot 阵容 |
| 小队交付 | 作为 Tech Lead，我把工程/评审/文档编成「研发小队」，只跟队长下需求，由队长分派 | 小队 + 队长协调 + 成员回报 |

---

## 3. 产品架构（摘要）

```
┌─────────────────────────────────────────────────────────────┐
│  Electron（mac / Win） 或 浏览器 → http://127.0.0.1:8799     │
│  React UI · 简体中文 · SSE 订阅                              │
└───────────────────────────┬─────────────────────────────────┘
                            │ HTTP + SSE
┌───────────────────────────▼─────────────────────────────────┐
│  Harness（Node，127.0.0.1:8799）                             │
│  Registry · TurnManager · Team Orchestrator · EventHub · Broker │
│  · JSON 元数据 + NDJSON 会话                                    │
└───────────────────────────┬─────────────────────────────────┘
                            │ spawn / stdio / JSON-RPC
        ┌───────────────────┼───────────────────┐
        ▼                   ▼                   ▼
   Cursor Agent          Codex            CodeBuddy
   （CLI）               （CLI）            （CLI）
```

数据目录：`~/.botmaestro/`（Windows：`%USERPROFILE%\.botmaestro\`）

### 3.1 频道与数据分层

```
Workspace
├── channels[]          # 频道（上下文）
│   ├── id, name
│   ├── sharedPrompt    # 频道共享指令（注入每次 turn）
│   ├── cwd             # 频道工作目录（优先于 Bot 默认 cwd）
│   ├── botIds[]        # 本频道可见 / 可聊的 Bot 阵容
│   └── teamIds[]       # 本频道可见 / 可聊的小队阵容
├── teams[]             # 小队（全局：名称、队长、成员、频道内 Thread）
│   ├── captainBotId    # 队长 Bot（接单与协调）
│   ├── memberBotIds[]  # 成员 Bot（由队长分派唤醒）
│   └── threads{ channelId → Thread }
├── bots[]              # Bot（全局联系人：人格、引擎、Bot 级系统指令）
│   └── threads{ channelId → Thread }
└── threads.*           # 频道内会话（ transcript、未读、置顶、审批态）
```

| 概念 | 类比 | 职责 |
|------|------|------|
| **Bot** | 联系人 | 引擎、模型、头像、Bot 级 `systemPrompt`、默认 cwd |
| **Channel（频道）** | 群聊/项目空间 | 命名上下文：共享指令、工作目录、Bot/小队阵容 |
| **Team（小队）** | 编组联系人 | 1 名队长 + N 名成员；用户对话面向小队，Harness 只向队长发起主 turn |
| **Thread** | 会话记录 | Bot：`(channelId, botId)`；小队：`(channelId, teamId)`；互不复用 |

**有效工作目录（v1.0）**：

- 单 Bot：`effectiveCwd = channel.cwd ?? bot.cwd`
- 小队：`effectiveCwd = channel.cwd ?? captain.cwd`（队长 Bot 的默认目录）

**有效系统指令（v1.0）**：

| 对话对象 | system 拼接顺序（由上到下） |
|----------|----------------------------|
| Bot | `bot.prompt` → `channel.sharedPrompt` |
| 小队（队长 turn） | `teamOrchestrationPrompt(team)` → `captain.prompt` → `channel.sharedPrompt` |
| 小队（成员子 turn） | `assignmentBrief`（队长下发） → `member.prompt` → `channel.sharedPrompt` |

**关系约束（v1.0）**：

- 小队 **引用** 既有 Bot，不复制引擎配置；队长与成员仍可单独出现在频道侧栏并 1 对 1 对话。
- 同一 Bot 可同时担任 A 队队长、B 队成员；删除 Bot 前须校验是否被小队引用（阻止或强制解绑）。
- 小队 Thread 与参与 Bot 的 Thread **历史不合并**；成员子 turn 结果以事件回写小队 Thread（UI 可展示「成员回报」气泡）。

### 3.2 服务端（Harness）定位

v1.0 的「服务端」指运行于用户本机的 **Harness** 进程（实现：`packages/harness`；CLI：`botmaestro serve`）。**云端同步服务**（G10）为独立后端，与 Harness 通过账号与 Sync API 协作，不替代本机执行 CLI（见 §4.10）。

| 维度 | 说明 |
|------|------|
| 角色 | 对话、编排、审批、持久化的 **唯一真相源**；UI 不长期依赖 `localStorage` 保存业务数据 |
| 网络 | 默认仅监听 `127.0.0.1:8799`；Web / Electron 渲染进程均通过 HTTP + SSE 访问 |
| 启动 | `botmaestro serve`；Electron 主进程 spawn 子进程并等待 `GET /health` |
| 诊断 | `botmaestro doctor`：端口、数据目录、三引擎 `probe()`（非常驻） |
| 托管 | 同一端口可提供 React 静态资源（`serve` 生产形态） |

**Harness 内部能力（产品视角）**：

```
Registry        频道 / Bot / 小队 CRUD 与阵容、引用校验
Chat + Turn     用户消息 → TurnManager → DriverHost → 子进程 CLI
EventHub        按 threadId 扇出 SSE；支持 Last-Event-ID / 心跳
TranscriptStore NDJSON 追加写；Thread 未读 / 置顶 / 摘要
PermissionBroker审批等待、超时拒绝、本地审计与目录级「始终允许」
TeamOrchestrator用户对小队消息 → 队长 turn →（P1）成员子 turn
```

客户端仅消费 **统一 RuntimeEvent**（见 §5.3）；引擎差异止于 Harness 内 Driver Adapter。

详设见 [SERVER.md](./SERVER.md)、[TECH.md](./TECH.md)。

---

## 4. 功能需求

### 4.1 Bot 与联系人（P0）

| ID | 需求 | 详情 |
|----|------|------|
| F-BOT-01 | Bot 列表 | 左侧列表：头像、名称、最后一条摘要、时间、未读角标 |
| F-BOT-02 | 创建 Bot | 名称、简介、系统指令、引擎类型、默认模型、工作目录 |
| F-BOT-03 | 编辑 / 删除 | 右键菜单：编辑资料、置顶、标为未读、删除（二次确认） |
| F-BOT-04 | 引擎绑定 | 每个 Bot 仅绑定一种引擎：Cursor Agent \| Codex \| CodeBuddy |
| F-BOT-05 | 引擎探测 | 设置页与创建向导中检测 CLI 是否在 PATH；缺失时展示安装指引链接 |

### 4.2 对话（P0）

| ID | 需求 | 详情 |
|----|------|------|
| F-CHAT-01 | 流式消息 | 助手回复逐字/逐块渲染；支持 Markdown、代码高亮 |
| F-CHAT-02 | 工具活动条 | 展示「正在执行：读文件 / 运行命令」等 chip |
| F-CHAT-03 | 发送附件 | v1.0：文本 + 粘贴图片（可选压缩）；CLI 能力不支持时提示 |
| F-CHAT-04 | 中断生成 | 工具栏「停止」→ Harness 中断当前 turn |
| F-CHAT-05 | 会话作用域 | 消息、清空、导出针对 **当前频道 × 当前选中联系人** 的 Thread（Bot 或小队） |
| F-CHAT-06 | 小队消息呈现 | 队长回复与成员回报在同一会话流中区分发送者（队长 / 成员名）；审批仍归属队长 turn |

### 4.3 频道（Channel）（P0）

对齐高保真原型：`prototype/index.html` + `app.js`（`botmaestro_prototype_workspace`）。

#### 4.3.1 概念与原则

- 频道用于**分离工作上下文**（如工作 / 个人 / 某仓库），**不复制 Bot 实体**。
- 同一 Bot 可加入多个频道；各频道 **Thread 互不影响**（未读、置顶、审批、历史独立）。
- 侧栏 = **当前频道阵容**：`channel.teamIds`（小队分区）+ `channel.botIds`（Bot 分区），非全局全量。
- 至少保留 **1 个频道**；删除频道需二次确认，并删除该频道下全部 Thread 数据。

#### 4.3.2 功能需求

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-CH-01 | 频道 Tab | P0 | 侧栏顶部横向 Tab 切换当前频道；当前 Tab 高亮 |
| F-CH-02 | 频道未读 | P0 | Tab 显示该频道下 **所有小队 + Bot** Thread 未读之和 |
| F-CH-03 | 新建频道 | P0 | Tab「+」→ 弹窗：名称、共享指令、工作目录、小队与 Bot 多选；至少选其一；创建后自动切入 |
| F-CH-04 | 编辑频道 | P0 | 「管理频道」或右键 Tab → 编辑上述字段与 **小队 + Bot** 阵容 |
| F-CH-05 | 删除频道 | P0 | 右键 Tab；至少保留 1 个；确认后删除频道及下属 Thread |
| F-CH-06 | Bot 阵容 | P0 | 每频道维护 `botIds`；仅阵容内 Bot 出现在侧栏与可对话 |
| F-CH-07 | 独立 Thread | P0 | Bot：`(channelId, botId)`；小队：`(channelId, teamId)`；切换频道即切换历史与审批态 |
| F-CH-08 | 共享指令 | P0 | 频道级文本，展示于详情栏；Harness 拼入 turn 上下文 |
| F-CH-09 | 频道工作目录 | P0 | 覆盖 Bot 默认 cwd；详情栏展示「有效工作目录」 |
| F-CH-10 | 新建 Bot 归属 | P0 | 新建 Bot 默认加入 **当前频道** 阵容（Bot 定义仍全局） |
| F-CH-11 | 从频道移除 | P0 | 右键 Bot「从本频道移除」：移出阵容，不删 Bot 与其他频道 Thread |
| F-CH-12 | 删除 Bot | P0 | 右键「删除 Bot（全局）」：从所有频道移除并删 Bot 定义 |
| F-CH-13 | 频道内置顶 | P0 | 置顶状态存于 Thread，仅影响当前频道排序 |
| F-CH-14 | 顶栏上下文 | P0 | Bot：`副标题 · 频道名 频道`；小队：`队长名 · N 名成员 · 频道名 频道` |
| F-CH-15 | 深链（可选） | P1 | URL `?channel=&bot=` 或 `?channel=&team=`（Web 原型已支持） |
| F-CH-16 | 小队阵容 | P0 | 每频道维护 `teamIds`；仅阵容内小队可对话（与 Bot 阵容并列） |

#### 4.3.3 默认数据（首次安装 / 重置）

| 频道 | 共享指令（摘要） | 工作目录 | 默认阵容 |
|------|------------------|----------|----------|
| 工作 | 项目研发、Harness/Driver | `…/project/bot` | 小队「研发小队」+ 工程/评审/文档 Bot |
| 个人 | 学习/实验，不改生产仓 | `~/notes` | 学习笔记 |

默认小队（工作频道）：

| 小队 | 队长 | 成员 | 说明 |
|------|------|------|------|
| 研发小队 | 工程助手 | 代码评审、文档官 | 用户向小队提需求，队长分派只读评审与文档更新 |

#### 4.3.4 Harness API（v1.0 草案）

> **完整服务端路由表**见 §4.9.4；本节保留频道/小队相关路径与 Turn 构造，便于频道需求评审。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/channels` | 列表 |
| POST | `/channels` | 创建 |
| PATCH | `/channels/:id` | 名称、sharedPrompt、cwd、botIds、teamIds |
| DELETE | `/channels/:id` | 删除（校验至少保留 1 个） |
| GET | `/channels/:id/roster` | 阵容：bots + teams 及各自 thread 摘要 |
| GET | `/teams` | 小队列表（全局定义） |
| POST | `/teams` | 创建小队（captainBotId、memberBotIds、名称等） |
| PATCH | `/teams/:id` | 编辑小队 |
| DELETE | `/teams/:id` | 删除小队（校验频道引用） |
| POST | `/channels/:channelId/bots/:botId/messages` | 向 Bot Thread 发送 |
| GET | `/channels/:channelId/bots/:botId/events` | SSE：Bot thread |
| POST | `/channels/:channelId/teams/:teamId/messages` | 向小队 Thread 发送（Harness 转队长 turn） |
| GET | `/channels/:channelId/teams/:teamId/events` | SSE：小队 thread（含成员子事件） |

Turn 上下文构造（服务端）：

```text
# Bot
cwd = channel.cwd || bot.cwd
system = concat(bot.prompt, channel.sharedPrompt)
threadId = `${channelId}:${botId}`

# 小队（用户消息入口）
threadId = `team:${channelId}:${teamId}`
botId = team.captainBotId
cwd = channel.cwd || captain.cwd
system = concat(teamOrchestrationPrompt(team), captain.prompt, channel.sharedPrompt)
```

#### 4.3.5 持久化（正式版）

| 路径 | 内容 |
|------|------|
| `~/.botmaestro/channels.json` | 频道元数据 |
| `~/.botmaestro/bots/<botId>/meta.json` | Bot 定义 |
| `~/.botmaestro/threads/<channelId>_<botId>.ndjson` | Bot 消息流（append-only） |
| `~/.botmaestro/threads/team_<channelId>_<teamId>.ndjson` | 小队消息流（append-only） |

原型使用浏览器 `localStorage` 键 `botmaestro_prototype_workspace`（含 `version: 3` 与小队），可从 `version: 2` / 旧 `bots` 结构迁移。

#### 4.3.6 频道相关非目标（v1.0）

- 频道级 **Auto 路由**（由模型自动选 Bot 回复）
- 频道 **@提及** 多 Bot 自由群聊（v1 为 1 对 1 选中 Bot 或小队；小队内成员由编排唤起）
- 频道 **导入/导出 YAML 团队包**（对齐 OpenMausBot Teams，规划 P2）
- 频道 **独立审批策略**（v1 全局 Broker 规则一致，仅 scope 为当前 thread）

### 4.4 小队（Team）（P0 · 原型 v0.3）

小队把多个既有 **Bot** 编为一组，对外呈现为单个聊天联系人；**队长**接收分配给该小队的全部用户消息，并在 Harness 内协调 **成员** 执行子任务。

#### 4.4.1 概念

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 全局唯一 |
| `name` | string | 侧栏与顶栏展示名 |
| `subtitle` | string | 可选简介 |
| `avatar` | string | 展示用（单字或图标）；与小队实体绑定，非队长头像 |
| `captainBotId` | ref → Bot | 队长；**唯一**对用户入口；审批、模型、引擎以队长为准 |
| `memberBotIds[]` | ref[] → Bot | 成员；不含队长；允许为空（退化为「仅队长」小队） |
| `threads[channelId]` | Thread | 小队在该频道的会话（消息、未读、置顶、审批态） |

**编排流程（v1.0 目标形态）**：

```
用户 → 小队 Thread
  → Harness：队长 startTurn（含编排 system prompt）
  → 队长输出计划 / 结构化分派（JSON 或约定标记，见 OQ-6）
  → Orchestrator：按分派依次（或并行 P2）startTurn 成员
  → 成员事件写入小队 Thread + 可选回灌队长做汇总 turn
  → turn.completed（小队维度）
```

**原则**：

- 用户 **不直接** 在小队 Thread 里 @ 单个成员（v1）；成员 turn 仅由 Orchestrator 唤起。
- 用户仍可与队长、成员 **分别** 1 对 1 聊天（Bot Thread），与小队 Thread 互不替代。

#### 4.4.2 功能需求

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-TM-01 | 小队列表 | P0 | 侧栏「小队」分区；显示队长名、成员数、未读 |
| F-TM-02 | 新建 / 编辑 | P0 | 名称、简介、选择队长、多选成员（队长不可重复为成员） |
| F-TM-03 | 频道阵容 | P0 | `channel.teamIds`；管理频道弹窗可勾选小队 |
| F-TM-04 | 独立 Thread | P0 | `threadId = team:${channelId}:${teamId}` |
| F-TM-05 | 队长接单 | P0 | POST 消息目标为小队时，Harness `startTurn` 使用队长 `botId` |
| F-TM-06 | 协调指令 | P0 | `system = teamOrchestrationPrompt(team) + captain.prompt + channel.sharedPrompt`（编排 prompt 含成员名册与分派职责） |
| F-TM-07 | 成员唤起 | P1 | 队长输出结构化分派后，Harness 串行/并行 `startTurn` 成员；事件带 `teamId`/`memberBotId` |
| F-TM-08 | 移除 / 删除 | P0 | 从频道移除小队；全局删除小队定义 |
| F-TM-09 | 深链（可选） | P1 | URL `?channel=&team=` |
| F-TM-10 | 详情栏 | P0 | 展示队长、成员列表、编排 prompt 摘要、「编辑小队」入口 |
| F-TM-11 | 搜索 | P0 | 侧栏搜索匹配小队名、队长/成员名、会话预览 |
| F-TM-12 | 置顶 / 未读 | P0 | 与小队 Thread 绑定，仅影响当前频道排序（同 Bot） |
| F-TM-13 | Bot 删除校验 | P0 | 删除/移除 Bot 时，若其为某小队队长或成员，提示先调整小队 |

#### 4.4.3 协调 Prompt（模板草案）

Harness 生成 `teamOrchestrationPrompt(team)`，最小包含：

1. 角色：你是小队「{name}」的队长。
2. 成员名册：`memberBotId`、展示名、各 Bot 的 `subtitle` / 职责摘要。
3. 行为：拆解用户任务；为每位成员生成可执行子任务说明；汇总成员结果后回复用户。
4. 约束：成员不可见的用户隐私、审批规则与频道 `sharedPrompt` 一致。

（正式版可另存 `teams/<id>/orchestration.md` 允许用户覆盖默认模板。）

#### 4.4.4 Harness Turn（草案）

```text
# 用户对小队发消息
threadId = `team:${channelId}:${teamId}`
botId = team.captainBotId
system = concat(teamOrchestrationPrompt(team), bot.prompt, channel.sharedPrompt)
cwd = channel.cwd ?? captain.cwd

# 成员子 turn（Orchestrator）
for each assignment in captain.plan:
  threadId = `team:${channelId}:${teamId}:member:${memberBotId}`
  botId = memberBotId
  system = concat(memberBrief, bot.prompt, channel.sharedPrompt)
```

#### 4.4.5 持久化（正式版）

| 路径 | 内容 |
|------|------|
| `~/.botmaestro/teams/<teamId>/meta.json` | 小队定义 |
| `~/.botmaestro/threads/team_<channelId>_<teamId>.ndjson` | 小队会话 |

原型 `localStorage`：`botmaestro_prototype_workspace`，`version: 3`，含 `teams[]`。

#### 4.4.6 非目标（v1.0）

- 成员在小队聊天内 **自由发言**（无编排的多 Bot 群聊）
- 跨小队 **共享记忆**
- 小队级 **独立引擎/模型**（沿用队长 Bot 配置）

### 4.5 审批（P0）

| ID | 需求 | 详情 |
|----|------|------|
| F-APR-01 | 审批卡片 | 内联展示：命令或文件路径、 diff 摘要（若有）、允许一次 / 始终允许本目录 / 拒绝 |
| F-APR-02 | 默认拒绝 | 超时 5 分钟未操作视为拒绝；CLI 收到取消 |
| F-APR-03 | 审计 | 本地记录审批结果（时间、用户动作、请求摘要） |
| F-APR-04 | 小队 scope | 小队会话内审批请求归属 **队长 turn**；`threadId` 仍为小队 Thread；成员子 turn 的审批单独记录但 UI 可聚合展示 |

### 4.6 设置（P0）

| ID | 需求 | 详情 |
|----|------|------|
| F-SET-01 | 引擎路径 | 可覆盖默认 CLI 二进制路径（Settings → 引擎） |
| F-SET-02 | 全局工作区 | 默认仓库根目录；**频道 cwd 优先于** Bot 默认；新建频道预填此值 |
| F-SET-03 | 外观 | 浅色 / 深色 / 跟随系统 |
| F-SET-04 | 关于 | 版本、Harness 端口、打开数据目录 |
| F-SET-05 | 密钥 | Electron：系统钥匙串；Web：会话内输入，不落盘明文（v1.0 若引擎靠 OAuth/已登录 CLI 可无 key） |

### 4.7 桌面壳 Electron（P0）

| ID | 需求 | 详情 |
|----|------|------|
| F-DESK-01 | 内嵌 Harness | 启动应用自动拉起 Harness 子进程，默认 8799 |
| F-DESK-02 | 单实例 | 二次打开聚焦已有窗口 |
| F-DESK-03 | mac 菜单栏 | 标准编辑菜单、关于、退出 |
| F-DESK-04 | Win 托盘（P1） | 最小化到托盘、显示 Harness 状态 |
| F-DESK-05 | 自动更新（P2） | electron-updater，可选关闭 |

### 4.8 Web（P0）

| ID | 需求 | 详情 |
|----|------|------|
| F-WEB-01 | 同 UI | 与 Electron 共用构建产物 |
| F-WEB-02 | 连接方式 | 开发：Vite 代理；生产：`botmaestro serve` 托管静态页 + API |
| F-WEB-03 | 限制说明 | 首次打开展示「需本机已运行 Harness」横幅 |

### 4.9 服务端 Harness（P0）

服务端需求面向 Harness 行为与对外 API；模块拆分与实施分期见 [SERVER.md](./SERVER.md)。

#### 4.9.1 生命周期与配置

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-SRV-01 | 启动 / 健康检查 | P0 | `botmaestro serve` 绑定可配置 host/port（默认 `127.0.0.1:8799`）；`GET /health` 返回版本与引擎探测摘要 |
| F-SRV-02 | 数据目录 | P0 | 默认 `~/.botmaestro/`；支持 `--data-dir` / 设置覆盖；首次启动写入 PRD 默认种子（§4.3.3） |
| F-SRV-03 | 优雅关闭 | P0 | 退出时中断进行中的 turn、关闭 SSE、刷盘 transcript；停止接收新请求 |
| F-SRV-04 | doctor | P1 | `botmaestro doctor` 检查端口占用、目录可写、三引擎是否可探测 |
| F-SRV-05 | 日志 | P1 | 本地滚动日志（默认 `~/.botmaestro/logs/`）；级别可配 |

#### 4.9.2 API 与流式

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-SRV-10 | REST 资源 | P0 | 频道、Bot、小队、设置之 CRUD；错误体含中文 `message` 与机器可读 `code` |
| F-SRV-11 | 发消息 | P0 | `POST .../bots/:id/messages`、`POST .../teams/:id/messages` → `202` + `turnId`；正文写入 transcript 再起 turn |
| F-SRV-12 | SSE 订阅 | P0 | `GET .../events`：`text/event-stream`；按 **当前 thread** 推送 RuntimeEvent；15s 心跳；支持 `Last-Event-ID` / `since` 补发 |
| F-SRV-13 | 中断 turn | P0 | `POST /turns/:turnId/interrupt`；小队场景级联中断进行中的成员 turn（见 OQ-7） |
| F-SRV-14 | 审批 API | P0 | `POST /approvals/:id`：`allow_once` \| `allow_dir` \| `deny`；与 PermissionBroker 唤醒 Driver |
| F-SRV-15 | 历史拉取 | P0 | `GET /transcripts/:threadId` 分页；`DELETE` 清空当前 thread（对应 UI「清空会话」） |
| F-SRV-16 | 引擎状态 | P0 | `GET /engines/status` 或合入 `/health`：三引擎 installed / version / loggedIn（OQ-2） |
| F-SRV-17 | 静态 UI | P0 | `botmaestro serve` 同端口托管 Web 构建产物（与 F-WEB-02 一致） |

#### 4.9.3 Turn 与并发

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-SRV-20 | Thread 互斥 | P0 | 同一 `threadId` 同时最多 1 个 active turn；进行中再发消息返回明确错误（中文提示「生成中」） |
| F-SRV-21 | 全局并发 | P0 | 不同 thread 可并行（支撑 G1）；全局 active turn 上限可配（默认 ≥8），超限 `429` |
| F-SRV-22 | 上下文构造 | P0 | 服务端统一 `buildTurnContext`：有效 cwd、system 拼接（§3.1）；小队用户入口仅 captain `botId` |
| F-SRV-23 | 持久化事件 | P0 | 推送到 SSE 的 runtime 事件同步追加 NDJSON（便于断线重放与导出） |

#### 4.9.4 Harness HTTP 一览（v1.0）

与 §4.3.4 频道 API、小队消息路径 **合并** 为完整服务端契约：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/health` | 健康与版本 |
| GET | `/engines/status` | 三引擎探测（可选与 health 合并） |
| GET/POST | `/channels` | 频道列表 / 创建 |
| PATCH/DELETE | `/channels/:id` | 编辑 / 删除（至少保留 1 个频道） |
| GET | `/channels/:id/roster` | 本频道 Bot + 小队阵容及 thread 摘要 |
| GET/POST | `/bots` | Bot 列表 / 创建 |
| GET/PATCH/DELETE | `/bots/:id` | 编辑 / 删除（校验小队引用，F-TM-13） |
| GET/POST | `/teams` | 小队列表 / 创建 |
| GET/PATCH/DELETE | `/teams/:id` | 编辑 / 删除 |
| POST | `/channels/:channelId/bots/:botId/messages` | Bot 对话 |
| GET | `/channels/:channelId/bots/:botId/events` | Bot thread SSE |
| POST | `/channels/:channelId/teams/:teamId/messages` | 小队对话（队长接单） |
| GET | `/channels/:channelId/teams/:teamId/events` | 小队 thread SSE |
| POST | `/turns/:turnId/interrupt` | 停止生成 |
| POST | `/approvals/:approvalId` | 审批决策 |
| GET/DELETE | `/transcripts/:threadId` | 历史 / 清空 |
| GET/PATCH | `/settings` | 全局设置（含引擎路径、默认 cwd、端口等） |

Turn 上下文构造规则仍见 §4.3.4 文末代码块；协议类型与错误码见 [TECH.md](./TECH.md)、[SERVER.md](./SERVER.md)。

#### 4.9.5 服务端非目标（v1.0）

- 监听 `0.0.0.0` 对外暴露（若调试需要须显式危险确认）
- Harness 内置多用户认证（v1.x 由 **账号服务 + 令牌** 注入，见 §4.10）
- v1.0 实现云端 Sync API（v1.x 交付 G9–G11）
- 频道级独立 Approval 策略（v1 全局 Broker，scope 为 thread）

### 4.10 账号与云端同步（v1.x · P1）

对齐 **G9–G11**；v1.0 可在设置页灰置「登录 / 同步」入口并预留 DTO 字段。

#### 4.10.1 账号（G9）

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-ACC-01 | 注册 / 登录 | P1 | 至少一种：邮箱+验证码、手机或 OAuth（具体见 OQ-9）；登录态 refresh token |
| F-ACC-02 | 退出 | P1 | 退出后清除本机会话令牌；可选保留离线 Workspace |
| F-ACC-03 | 设备列表 | P2 | 展示已登录设备；支持踢下线 |
| F-ACC-04 | 与 Harness 关系 | P1 | 本机 Harness 仍为对话真相源；同步为 **后台任务**，不阻塞发消息 |

#### 4.10.2 同步（G10）

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-SYNC-01 | 同步范围 | P1 | 默认同步：`channels.json`、Bot/Team `meta.json`、thread 索引；transcript 按用户选择 |
| F-SYNC-02 | 增量同步 | P1 | 基于版本号 / 更新时间；断点续传；冲突默认 **最后写入胜**（OQ-10 可改） |
| F-SYNC-03 | 首登拉取 | P1 | 新设备登录后拉取云端 Workspace；与本机数据合并策略可提示用户选择 |
| F-SYNC-04 | 离线 | P1 | 未登录或未同步时与 v1.0 本机模式一致 |
| F-SYNC-05 | 不同步项 | P0 | 审批审计、引擎密钥、CLI 路径等敏感项 **默认不上云**（仅本机） |

#### 4.10.3 安全与合规（G11）

| ID | 需求 | 优先级 | 详情 |
|----|------|--------|------|
| F-SYNC-06 | 传输加密 | P1 | HTTPS / TLS 1.2+ |
| F-SYNC-07 | 存储加密 | P1 | 服务端静态加密；transcript 可选客户端加密后上传（OQ-11） |
| F-SYNC-08 | 删除权 | P1 | 账号注销 / 「删除云端数据」；保留本机副本选项 |
| F-SYNC-09 | 同步状态 UI | P1 | 设置页：上次同步时间、失败重试、暂停同步 |

#### 4.10.4 架构摘要

```
本机 Harness（对话、CLI、审批）
       │  Sync Client（登录后）
       ▼
云端 Account + Sync API（元数据 / 可选 transcript）
       ▲
其他设备 Harness + 同一 userId
```

详设见 [TECH.md §19](./TECH.md)、[SERVER.md §6.4](./SERVER.md)（Sync Client 草案路由）。

---

## 5. 引擎驱动（技术需求）

### 5.1 Driver 抽象

每个引擎实现统一 SPI（与 OpenMausBot 思路一致）：

- `probe()`：检测 CLI 版本与登录状态
- `listModels(botId)`：可选；不支持则读配置默认模型
- `startTurn({ threadId, channelId, botId, teamId?, role?: 'captain'|'member', prompt, cwd, images })`
  - Bot：`threadId = ${channelId}:${botId}`
  - 小队队长：`threadId = team:${channelId}:${teamId}`，`botId = captainBotId`
  - 小队成员：`threadId = team:${channelId}:${teamId}:member:${memberBotId}`，`role = member`
- `interrupt(turnId)`（支持中断队长 turn；成员子 turn 可级联取消，见 OQ-7）
- 通过回调推送 `RuntimeEvent` 流

### 5.1.1 Team Orchestrator（Harness 内）

| 职责 | 说明 |
|------|------|
| 解析队长分派 | 从队长 turn 输出提取成员任务列表（格式见 OQ-6） |
| 调度成员 turn | v1 默认 **串行**；失败时向小队 Thread 推送 `turn.failed` 并中止或跳过（策略见 OQ-7） |
| 事件归一化 | 成员流式内容标 `memberBotId`，写入小队 Thread |
| 汇总（可选） | 全部成员完成后，可自动再启一轮队长 turn 生成最终回复 |

### 5.2 引擎映射（实施前需在环境中校验命令行）

| 引擎 | 预期 CLI | 协议（调研项） | MVP 行为 |
|------|----------|----------------|----------|
| Cursor Agent | `cursor agent` 或文档指定子命令 | 流式 JSON / ACP（以官方为准） | 只读 + 写文件需审批 |
| Codex | `codex` | OpenAI Codex CLI stream-json | 同上 |
| CodeBuddy | `codebuddy` 或厂商文档命令 | 以厂商 stream 格式为准 | 同上 |

**风险**：三家 CLI 协议可能不同 → v1.0 在 Harness 内做 **Adapter 层**，UI 只认统一事件类型。

### 5.3 统一 RuntimeEvent（最小集）

| 事件 | 说明 |
|------|------|
| `turn.started` | 开始 |
| `message.delta` | 文本增量 |
| `tool.invoked` | 工具开始 |
| `approval.required` | 需用户确认 |
| `approval.resolved` | 已处理 |
| `turn.completed` | 正常结束 |
| `turn.failed` | 错误码 + 中文可读说明 |
| `engine.unavailable` | CLI 缺失或未登录 |
| `team.member.assigned` | 队长分派已解析；含 `memberBotId`、任务摘要 |
| `team.member.started` | 成员子 turn 开始 |
| `team.member.completed` | 成员子 turn 结束 |
| `team.orchestration.completed` | 小队整轮协调结束（含可选汇总） |

---

## 6. 信息架构与导航

```
┌──────────────┬────────────────────────────────┬──────────────┐
│ 侧栏         │ 主聊天区                        │ 详情（可选）  │
├──────────────┼────────────────────────────────┼──────────────┤
│ 搜索         │ 顶栏：联系人名 · 引擎 · 模型     │ 频道共享指令 │
│ 频道 Tab +   │ 小队：队长 · 成员数 · 频道名     │ 有效工作目录 │
│ 「管理频道」 │ 消息流 + 审批（本 thread）       │ 小队/Bot 详情│
│ 小队 + Bot   │ 输入区 · 发送 · 停止             │ 引擎状态     │
│ 新建小队/Bot │                                  │              │
│ 设置（底）   │                                  │              │
└──────────────┴────────────────────────────────┴──────────────┘
```

**主导航**：对话（默认）、Triggers（灰置 v1）、设置。

---

## 7. 交互与文案规范

- 按钮：允许 / 拒绝 / 停止 / 发送 / **新建小队** / 新建 Bot / 管理频道 / 保存
- 频道：「工作」「个人」等用户命名；Tab「+」新建；右键 Tab 编辑/删除
- 小队标签：侧栏联系人名旁展示「小队」徽标；顶栏引擎 pill 可为「队长 · {引擎名}」
- 空状态：「本频道暂无小队或 Bot，点管理频道或新建小队添加」
- 空状态（小队会话）：「发给本小队的任务由队长接收，并在本频道独立保存」
- 空状态（Bot 会话）：「在本频道与此 Bot 的对话将单独保存」
- 右键小队：置顶、未读、编辑小队、从本频道移除、删除小队（全局）
- 错误示例：「未检测到 Codex CLI，请在设置中配置路径或安装后重试。」
- 引擎显示名：**Cursor Agent**、**Codex**、**CodeBuddy**（不翻译品牌）

---

## 8. 非功能需求

| 类别 | 要求 |
|------|------|
| 性能 | 首屏 < 2s（Electron 冷启动除外）；SSE 延迟 < 200ms（本机） |
| 安全 | Harness 仅监听 127.0.0.1；无 `nodeIntegration`；CSP 收紧 |
| 服务端可用性 | Harness 崩溃后 UI 可感知（`/health` 失败）；Electron 可重启子进程（P1） |
| 服务端容量 | 单消息正文 ≤1MB；图片附件合计 ≤10MB（可配）；审批默认 5 分钟超时 |
| 隐私 | 对话不出本机；可选匿名崩溃统计（默认关） |
| 兼容 | macOS 13+（Apple Silicon / Intel）；Windows 10/11 x64 |
| 无障碍 | 焦点环、审批卡片支持键盘 Tab + Enter |

---

## 9. 里程碑

| 阶段 | 周期（估） | 交付 |
|------|------------|------|
| M0 | 1 周 | PRD + 原型 + protocol 事件表 |
| M1 | 2 周 | **Harness S1–S2**：health、发消息、SSE、NDJSON、Codex、审批、`botmaestro serve` + Web 聊天 |
| M2 | 2 周 | **Harness S3–S4**：三引擎 + 频道/小队/Bot API + Thread 隔离 + 队长接单（成员唤起 P1） |
| M3 | 1 周 | Electron mac/Win 打包 + 密钥存储 |
| M4 | 1 周 | 打磨、文档、内测 |
| M5 | 3–4 周 | **G9–G11**：账号服务、Sync Client、加密同步、双设备验收 |

---

## 10. 成功指标（内测）

- 安装后 10 分钟内完成首个 Bot 对话
- 三引擎至少各 10 次成功 turn
- 审批路径 100% 覆盖写文件与 shell 类工具（人工用例）
- 同一 Bot 在工作/个人两频道各 5 轮对话，切换频道历史不串线
- 频道 cwd 变更后，新 turn 使用新目录（人工核对 Harness 传参）
- 工作频道「研发小队」完成 1 次端到端：用户仅对队长发言 → 至少 1 名成员子 turn → 小队 Thread 可见成员回报
- 同一队长 Bot 在小队 Thread 与 Bot Thread 各 3 轮对话，历史互不串线
- `botmaestro serve` 启动后 `curl /health` 成功；停止进程后 UI 显示未连接
- 刷新页面后同 thread 历史从 `GET /transcripts` 恢复，与 NDJSON 一致
- SSE 断线 30s 内重连可补发或靠 transcript 重放，流式不串 thread
- （v1.x）同账号第二台设备登录后 5 分钟内看到与设备 A 一致的 Bot/频道/小队阵容
- （v1.x）开启 transcript 同步后，选定 thread 在第二台设备可打开完整历史
- （v1.x）关闭同步后本机对话正常；云端数据可按设置一键删除

---

## 11. 开放问题

| # | 问题 | 负责人 | 截止 |
|---|------|--------|------|
| OQ-1 | CodeBuddy / Cursor Agent 官方非交互与 stream 参数 | 研发 | M0 结束前 |
| OQ-2 | 各引擎「已登录」探测方式 | 研发 | M1 |
| OQ-3 | 产品正式名称与域名 | 产品 | **名称：BotMaestro**；域名待定 |
| OQ-4 | 频道共享指令与 Bot 指令冲突时优先级（v1 为简单拼接） | 产品/研发 | M2 |
| OQ-5 | 是否允许「空阵容频道」仅作占位 | 产品 | M2 |
| OQ-6 | 队长 **分派输出** 协议（JSON schema vs 固定 markdown 块） | 研发 | M2 |
| OQ-7 | 成员子 turn **失败/中断** 策略：中止整轮 vs 跳过并标注 | 研发 | M2 |
| OQ-8 | 成员子 turn 是否默认 **串行**；并行上限与资源占用 | 研发 | M3 |
| OQ-9 | 账号体系：邮箱 / 手机 / OAuth 优先级与实名要求 | 产品/研发 | M5 前 |
| OQ-10 | 同步冲突策略：LWW vs 按实体合并 vs 手动解决 | 产品/研发 | M5 |
| OQ-11 | transcript 是否默认 **端对端加密** 上云 | 安全/研发 | M5 |
| OQ-12 | 云端部署形态：自建 vs 托管 BaaS | 研发 | M5 前 |

---

## 12. 附录

- 高保真原型：`prototype/index.html`（频道 + 小队 v0.3，逻辑见 `prototype/app.js`）
- 频道 / 小队交互说明：`prototype/README.md`
- 技术方案：[TECH.md](./TECH.md)
- 服务端（Harness）规划：[SERVER.md](./SERVER.md)
- 小队数据示例（原型）：

```json
{
  "id": "squad-dev",
  "name": "研发小队",
  "captainBotId": "eng",
  "memberBotIds": ["review", "docs"],
  "threads": { "work": { "messages": [], "unread": 0 } }
}
```
- 视觉参考：OpenMausBot 三栏 IM 布局 + 审批卡片
- 许可证：待定（建议 Apache-2.0 若计划开源）