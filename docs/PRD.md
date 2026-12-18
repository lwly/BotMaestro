# BotMaestro 产品需求文档 PRD

| 字段 | 内容 |
|------|------|
| 版本 | 当前实现（取代 v0.5 频道模型；v0.6 增量已落地，并含其后的远程指挥与手机端） |
| 日期 | 2026-12-02 |
| 状态 | 与仓库代码对齐。增量提案见 [reviews/PRD-v0.6-projects-sessions.md](./reviews/PRD-v0.6-projects-sessions.md)，以本文与代码为准 |
| 平台 | Web（连本机 Harness）+ Electron（macOS、Windows）+ 手机 uni-app |
| 语言 | 简体中文 UI |
| 引擎 | Codex、Cursor Agent、CodeBuddy、dsh、Devin、Claude Code、OpenCode、Kiro、GitHub Copilot、Qoder、Qoder CN、Grok Build、Gemini CLI |
| 原型 | [prototype/index.html](../prototype/index.html) |

---

## 1. 背景与目标

### 1.1 愿景

**像微信一样管一支本地 AI 团队。** 左侧是项目和会话，中间是对话。Bot 有独立人格与引擎，小队指定队长接单。执行留在本机：Harness 拉起已登录的 CLI。离开电脑时，用手机看会话、发消息、点审批；云端只转发信封，对话正文在电脑和手机之间加密。

### 1.2 已落地的产品目标

| 编号 | 目标 | 当前验收 |
|------|------|----------|
| G1 | 多会话并行 | 多个会话可同时存在；切换不丢该会话的流式状态 |
| G2 | 多引擎 | Codex、Cursor、CodeBuddy、dsh 各可完成一轮问答；未安装或未登录时友好降级，不打挂工作区 |
| G3 | 审批卡片 | mock driver 发出 `approval.required` 时，桌面端可「允许一次 / 允许目录 / 拒绝」。真实 CLI 不产生该事件，BotMaestro 不替它们拦截 Shell 或写文件 |
| G4 | Web + 桌面 | 浏览器与 Electron 共用 `packages/ui` |
| G5 | 中文 | 界面、空状态、错误文案为简体中文 |
| G6 | 项目上下文 | 至少 2 个项目；项目有名称、项目指令、工作目录；会话可再覆盖 cwd 与附加指令 |
| G7 | 小队 | 全局小队：1 名队长 + N 名成员。用户只跟小队会话说话，队长接单 |
| G8 | 本机 Harness | `127.0.0.1` 上 REST + SSE。项目、Bot、小队、会话、审批以 Harness 为唯一真相源 |
| G9 | 本机账号 | 注册 / 登录 / 退出 / refresh。默认 mock，数据在本机 |
| G10 | 同步 | 登录后可推拉项目、会话、Bot、小队元数据。transcript 默认关闭。默认同步后端是本机 mock |
| G11 | 同步可控 | 可暂停、重试、删除云端副本（默认可留本机）。密钥、CLI 路径、cwd、审批审计不上云 |
| M-G | 远程指挥 | 手机 uni-app 经 relay 配对后查看会话、发消息、中断、裁决审批。有 contentKey 后拒绝明文 RPC |

### 1.3 非目标

- 云桌面 / 远程 VM 上执行 Agent
- 应用市场、语音通话、定时任务、Webhook
- Linux 桌面版
- 甘特图、看板、工单流
- 手机端创建或编辑 Bot、小队、项目（手机可在已有项目里新建会话）
- 替 Codex / Cursor / CodeBuddy / dsh 真实 CLI 做命令级审批

---

## 2. 用户与场景

| 场景 | 用户故事 | 关键能力 |
|------|----------|----------|
| 结对编程 | 在「工作」项目里打开「工程助手」会话，让它改本机仓库 | 项目 cwd、会话 cwd、流式回复 |
| 同一 Bot 多件事 | 对「工程助手」再建一个会话写文档，和改 bug 的上下文分开 | 一项目多会话，对象可重复 |
| 小队交付 | 只跟「研发小队」说话，队长接单，成员回报出现在同一会话 | 小队会话、成员气泡 |
| 离开电脑 | 通勤时用手机看进展、补一句需求、点审批 | 配对、加密透传、审批 |
| 专岗阵容 | 工程助手和代码评审是全局 Bot，任意项目的新会话都能选 | Bot / 小队不挂在项目阵容上 |

---

## 3. 信息模型

```
Workspace（~/.botmaestro）
├── projects[]                 # 项目：name、sharedPrompt、cwd
├── bots[]                     # 全局 Bot：人格、引擎、模型、prompt、skillIds、mcpServerIds
├── skills.json                # 本机技能目录（不复制 SKILL.md）
├── mcp-servers.json           # 本机 MCP；环境变量值不进 relay
├── teams[]                    # 全局小队：captainBotId、memberBotIds
└── sessions[]                 # 会话：projectId、targetType、targetId、name
    └── transcript             # threads/<sessionId>.ndjson
```

| 概念 | 职责 |
|------|------|
| **项目** | 工作空间。共享指令叫「项目指令」。至少保留 1 个，删最后一个返回 `LAST_PROJECT` |
| **会话** | 在某个项目里和某一个 Bot 或某一支小队聊天。同一对象可开多个会话。承接未读、置顶、归档、审批态 |
| **Bot** | 全局联系人。引擎四选一，可勾选技能和 MCP。删除时级联其会话，确认框写明影响会话数；仍被小队引用时先拦住 |
| **小队** | 全局编组。用户入口是队长。成员子 turn 写入同一会话 transcript，用 `memberBotId` 区分气泡 |

有效上下文：

```text
cwd    = session.cwd ?? project.cwd ?? bot.cwd
system = bot.prompt + project.sharedPrompt + session.extraPrompt + Bot 勾选的技能 + 本条消息引入的技能

小队用户消息：botId = captain；system 前再加队长编排说明
成员子 turn：与主会话共用 sessionId 作为 threadId
```

种子数据：项目「工作 / 个人」；Bot「工程助手 / 代码评审」；小队「研发小队」（队长工程助手，成员代码评审）；工作项目下三条会话，个人项目下一条「工程助手」。

旧版 `channels.json`（含 `botIds` / `teamIds`）在启动时迁到 `projects.json` + `sessions.json`，transcript 改名为 `<sessionId>.ndjson`。没有 `/channels` 兼容路由。

---

## 4. 桌面与 Web

信息架构以 `packages/ui` 为准，原型复刻同一套布局。

```
┌────────────┬──────────────────────────────┬────────────┐
│ 项目树     │ 顶栏：会话名 · 引擎 pill      │ 详情（默认收起）│
│  └ 会话    │ 上下文条（默认收起）          │ 项目 / 会话 / 对象 │
│            │ 消息流 + 审批卡片             │            │
│ ⚙ 设置     │ 输入框（可拖高，可附图，可引入技能和 MCP）│            │
└────────────┴──────────────────────────────┴────────────┘
```

### 4.1 侧栏

- 标题 BotMaestro + 连接点。可收成窄轨：项目首字、会话数、设置。
- 「＋ 新会话」作用于当前项目；「+ 项目」新建项目。
- 树：项目可折叠。其下为未归档会话，置顶在前。会话徽章为「Bot」或「小队」。
- 会话「⋯」：置顶、重命名（转到详情面板）、归档、删除。已归档收在「已归档」里，可取消归档。
- 底部只有「设置」。Bot 和小队不在首页侧栏管理。

### 4.2 主区

- 标题是会话名。上下文条默认收起（`localStorage` 键 `botmaestro.ctxCollapsed`），展开后显示项目、Bot 或小队、会话 id、目录、项目指令。
- 引擎 pill：小队会话显示「队长 · {引擎}」。引擎未就绪时标「不可用」。
- 右上：浅色/深色（默认深色，键 `botmaestro.theme`）、展开详情、清空会话、Harness「已连接 / 未连接」。
- 空项目、未选会话、空会话各有中文空状态。空会话给出可点进输入框的建议句。
- 气泡：用户是「你」，助手是「助手」，小队成员是「成员 {memberBotId}」。助手正文用 Markdown。工具步骤在正文上方。气泡底部有时间，可复制全文。还没有增量时显示「思考中 · Ns」。
- 输入区是一张卡片。上沿可拖高，双击恢复自动高度。输入 `/` 弹出技能和 MCP（dsh 只有技能），选中后变成这一轮的标签，和 Bot 上已勾选的合并。可点「＋ / 图片」，或粘贴、拖入 png / jpeg / webp / gif。工具栏还有「新会话」。生成中显示「停止」，发送是 ↑。Enter 发送，Shift+Enter 换行。同一会话忙碌时拒绝再发。
- 断线有横幅，可重新加载。

### 4.3 详情面板

默认收起。展开后：

- 项目：名称、工作目录、编辑、删除（二次确认，列出将被级联删除的会话数）
- 会话：重命名、置顶、归档、删除；会话设置默认折叠（会话级工作目录、附加指令，留空则沿用项目）
- 对象：Bot 或小队资料（引擎、模型、人设），以及编辑 / 删除入口
- 引擎状态列表，可刷新。当前对象的引擎未安装时给出提示

### 4.4 设置（弹窗，左右分栏）

| Tab | 内容 |
|-----|------|
| 账号 | 邮箱密码注册 / 登录 / 退出（本机 mock） |
| 同步 | 状态、策略、立即同步、暂停、删除云端数据。默认同步元数据，transcript 默认关 |
| 远程指挥 | 连接状态、云端地址（保存并重连）、生成配对码之后才出现二维码、6 位码和加密密钥。默认不连接，生成配对码时按需启用；`BOTMAESTRO_RELAY_ENABLED=true` 可启动即连接 |
| Bot 管理 | 列表与新建 / 编辑 / 删除。字段有名称、引擎、模型（能拉到目录就下拉，否则手填）、系统指令、技能、MCP。dsh 不显示 MCP 勾选 |
| 小队管理 | 队长与成员 |
| 技能 | 登记含 SKILL.md 的本机目录。Bot 勾选的，和输入框这一轮引入的，正文都写进提示词 |
| MCP | 登记 stdio 或 http 服务器。Bot 勾选的和输入框这一轮引入的，只在 Cursor、Codex、CodeBuddy、Claude Code、GitHub Copilot、Qoder、Qoder CN 这一轮调用里带上，不改它们的全局配置。dsh、Devin、OpenCode、Kiro、Grok、Gemini 不调用 |
| 引擎密钥 | Cursor 的 Key。Web 只注入当前进程；桌面端进系统钥匙串。不写入 `settings.json`。dsh 不在这里配密钥 |

新建会话弹窗：Bot / 小队两个 Tab、搜索、可选会话名。没有 Bot 或小队时，提示去设置里创建。

项目弹窗只有名称、项目指令、工作目录，没有阵容勾选。

### 4.5 审批

桌面卡片三钮：**允许一次**、**允许目录**、**拒绝**。超时默认拒绝。「允许目录」写入本机规则，命中前缀后自动允许一次。

试玩：对 mock Bot 发送「请执行审批测试」。

---

## 5. 手机指挥端

客户端是 `apps/mobile-uniapp`（Vue 3 + Pinia），不是 Expo。H5 开发端口 `5174`。详述见 [mobile-PRD.md](./mobile-PRD.md)。

底栏三个 Tab：**会话**、**设备**、**我的**。

- **配对**：扫码（JSON 里带 `relayUrl`、`code`、`contentKey`）或手输 6 位码并粘贴加密密钥。只输码、没有密钥，不能完成配对。
- **会话**：按项目分组，可新建会话（选已有项目 + 全局 Bot 或小队）。不能在手机上改 Bot、小队、项目定义。
- **会话详情**：历史、Markdown、工具 chip、停止、输入。审批只有 **允许一次 / 拒绝**，没有「允许目录」。
- **设备**：当前电脑在线状态、重新配对、解绑。
- **我的 → 设置**：应用内通知、外观（系统 / 浅色 / 深色，默认深色）、云端地址（可带 `?sharecode=`；软键盘弹不出时可用系统弹窗填写）。

执行、CLI、审批裁决仍在电脑端。relay 纯内存，不落 transcript。

---

## 6. 引擎

| 引擎 | 接入 | Driver |
|------|------|--------|
| Codex | `codex --version` / `codex doctor`；默认 mock，`BOTMAESTRO_CODEX_DRIVER=cli` 切真 CLI | `@botmaestro/driver-codex` |
| Cursor Agent | `agent --version`；非交互加 `--trust` | `@botmaestro/driver-cursor` |
| CodeBuddy | `codebuddy -V`；权限由 `--permission-mode` 控制 | `@botmaestro/driver-codebuddy` |
| dsh | `dsh -V`；`dsh headless --json`。可用 `BOTMAESTRO_DEEPSEEK_DSH_BIN` 指定可执行文件 | `@botmaestro/driver-deepseek` |
| Devin | `devin --version` / `devin auth status`；`devin --print` 单轮非交互。可用 `BOTMAESTRO_DEVIN_BIN` 指定可执行文件 | `@botmaestro/driver-devin` |
| Claude Code | `claude --version`；`claude -p --output-format stream-json --verbose` 单轮非交互。可用 `BOTMAESTRO_CLAUDE_BIN` 指定可执行文件 | `@botmaestro/driver-claude` |
| OpenCode | `opencode --version`；`opencode run --format json` 单轮非交互。可用 `BOTMAESTRO_OPENCODE_BIN` 指定可执行文件 | `@botmaestro/driver-opencode` |
| Kiro | `kiro-cli --version` / `kiro-cli whoami`；`kiro-cli chat --v3 --no-interactive --output-format stream-json` 单轮非交互。可用 `BOTMAESTRO_KIRO_BIN` 指定可执行文件 | `@botmaestro/driver-kiro` |
| GitHub Copilot | `copilot --version`；`copilot -p --output-format json` 单轮非交互。可用 `BOTMAESTRO_COPILOT_BIN` 指定可执行文件 | `@botmaestro/driver-copilot` |
| Qoder | `qoder --version` / `qoder status -o json`；`qoder -p --output-format stream-json` 单轮非交互。可用 `BOTMAESTRO_QODER_BIN` 指定可执行文件 | `@botmaestro/driver-qoder` |
| Qoder CN | `qodercn --version` / `qodercn status -o json`；国内版独立账号。可用 `BOTMAESTRO_QODERCN_BIN` 指定可执行文件 | `@botmaestro/driver-qodercn` |
| Grok Build | `grok --version`；`grok -p --output-format streaming-json` 单轮非交互。可用 `BOTMAESTRO_GROK_BIN` 指定可执行文件 | `@botmaestro/driver-grok` |
| Gemini CLI | `gemini --version`；`gemini -p --output-format stream-json` 单轮非交互。可用 `BOTMAESTRO_GEMINI_BIN` 指定可执行文件 | `@botmaestro/driver-gemini` |

统一事件包括 `message.delta`、`turn.completed`、`turn.failed`、`engine.unavailable`。`approval.required` 目前来自 mock driver。

---

## 7. 远程指挥安全（产品约束）

- 配对码一次性、约 5 分钟。扫码载荷含 contentKey；手输必须同时粘贴这串密钥。云端不保存密钥。
- 已有 contentKey 时，电脑端拒绝非密封 RPC，避免中转冒充手机下发 `send_message` / `resolve_approval`。
- 密封绑定 method、id、deviceId，并防重放。
- 解绑或重新配对会更换密钥；旧手机不能继续解密。
- relay 只转发信封。公网部署前面挂 TLS（WSS）。

---

## 8. 服务端契约（摘要）

完整路由以 Harness 代码与 OpenAPI 为准，[SERVER.md](./SERVER.md) §6 与之对齐。

| 能力 | 路径 |
|------|------|
| 项目 | `GET/POST /projects`，`GET/PATCH/DELETE /projects/:id` |
| 会话 | `GET/POST /projects/:id/sessions`，`GET/PATCH/DELETE /sessions/:id` |
| 发消息 / 流 | `POST /sessions/:id/messages`，`GET /sessions/:id/events` |
| 历史 | `GET/DELETE /transcripts/:threadId`（threadId = sessionId） |
| Bot / 小队 | `/bots`、`/teams`，另有 `.../impact` 供删除确认 |
| 技能 | `GET/POST /skills`，`DELETE /skills/:id`（只删登记，不删目录） |
| MCP | `GET/POST /mcp-servers`，`PATCH/DELETE /mcp-servers/:id`。环境变量值留在本机 |
| 审批 / 中断 | `POST /approvals/:id`，`POST /turns/:turnId/interrupt` |
| 设置 / 引擎 | `GET/PATCH /settings`，`GET /engines/status`，`GET /engines/:id/models` |
| 远程指挥 | `GET /relay/status`，`PUT /relay/url`，`POST /relay/pairing-code` |
| 账号 / 同步 | `/account/*`，`/sync/status|policy|run`，`POST /sync/cloud-data/delete` |

本机 API：Host 必须是 loopback，并校验本机令牌（页面 meta 注入，或 `Authorization`）。Electron 经 IPC 取令牌。

---

## 9. 非功能

| 类别 | 要求 |
|------|------|
| 隐私 | 默认数据在 `~/.botmaestro`。对话正文不上 relay。同步默认不含 transcript |
| 安全 | Harness 默认只听 `127.0.0.1`。桌面端无 `nodeIntegration` |
| 容量 | 单条正文约 1MB；图片合计约 10MB。审批默认 5 分钟超时 |
| 兼容 | macOS 与 Windows 桌面；手机为 uni-app（H5 / App） |
| 无障碍 | 主要控件有焦点环；审批卡片可用键盘 |

---

## 10. 附录

- 高保真原型：[prototype/README.md](../prototype/README.md)
- 技术方案：[TECH.md](./TECH.md)
- 服务端：[SERVER.md](./SERVER.md)
- 手机端：[mobile-PRD.md](./mobile-PRD.md)、[mobile-TECH.md](./mobile-TECH.md)
- 部署：[DEPLOY.md](./DEPLOY.md)
