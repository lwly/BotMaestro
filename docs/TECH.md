# BotMaestro 技术方案

| 字段 | 内容 |
|------|------|
| 版本 | 当前实现 |
| 日期 | 2026-12-02 |
| 状态 | 对齐 [PRD.md](./PRD.md)。领域模型是 Project / Session，不是 Channel 阵容。下文里程碑段落里的「频道」只表示当时计划 |
| 读者 | 研发、架构评审 |
| 服务端详设 | [SERVER.md](./SERVER.md)（Harness 模块、路由、时序、分期；Sync 见 §6.4） |

---

## 1. 文档目的与范围

### 1.1 目的

将 PRD 中的产品目标转化为可落地的工程设计与实施路径，明确：

- 进程边界、模块职责与依赖方向
- 统一 Runtime 事件协议与 REST/SSE 契约
- 四引擎 CLI 适配策略与小队编排实现
- 仓库布局、里程碑与质量门禁

### 1.2 MVP 范围（与 PRD G1–G7 对齐）

| 目标 | 技术交付物 |
|------|------------|
| G1 多会话并行 | Turn 池 + 按 `sessionId`（即 `threadId`）隔离的 SSE 订阅与缓冲 |
| G2 多引擎 | `Driver` SPI + Codex / Cursor / CodeBuddy / dsh |
| G3 审批 | `PermissionBroker`。`approval.required` 来自 mock driver；真实 CLI 走各自权限模式 |
| G4 Web + 桌面 + 手机 | 同一 Vite UI；Harness 静态托管 + Electron 子进程；手机 uni-app 经 relay |
| G5 中文 | 界面硬编码 zh-CN |
| G6 项目与会话 | `projects.json` + `sessions.json`；`threadId = sessionId`；cwd / prompt 见 §5.3 |
| G7 小队 | `TeamOrchestrator`；成员事件写入同一 session transcript |

### 1.3 非目标（v1.0）

与 PRD §1.3 一致：无云 VM 执行、无 Linux 桌面、无应用市场 / 语音 / 定时任务 / Webhook。手机不创建或编辑 Bot、小队、项目定义。账号与同步是本机 mock，见 §19。

---

## 2. 总体架构

### 2.1 逻辑视图

```
┌─────────────────────────────────────────────────────────────────┐
│  Client（React 19 + TypeScript）                                 │
│  · 三栏：项目树 / 会话 / 详情（详情默认收起）                     │
│  · EventSource / fetch → Harness                                  │
│  · 本地状态：activeProjectId / activeSessionId / 流式缓冲          │
└────────────────────────────┬────────────────────────────────────┘
                             │ HTTP (JSON) + SSE
                             │ 仅 127.0.0.1:8799（可配置）
┌────────────────────────────▼────────────────────────────────────┐
│  Harness（Node ≥20，单进程）                                      │
│  ┌──────────┐ ┌─────────────┐ ┌──────────────┐ ┌──────────────┐ │
│  │ HTTP API │ │ EventBus    │ │ Registry     │ │ TurnManager  │ │
│  │          │ │             │ │ proj/session │ │ 并发 turn    │ │
│  └────┬─────┘ └──────▲──────┘ └──────────────┘ └──────┬───────┘ │
│  ┌────▼──────────────┴────────────────────────────────▼───────┐ │
│  │ TeamOrchestrator · PermissionBroker · TranscriptStore      │ │
│  └────────────────────────────┬───────────────────────────────┘ │
│  ┌────────────────────────────▼───────────────────────────────┐ │
│  │ DriverHost：probe / startTurn / interrupt                   │ │
│  └────────────────────────────┬───────────────────────────────┘ │
└───────────────────────────────┼─────────────────────────────────┘
                                │ child_process spawn, stdio
              ┌─────────────────┼─────────────────┐
              ▼                 ▼                 ▼
     Cursor / Codex / CodeBuddy / dsh
```

### 2.2 部署形态

| 形态 | Harness | UI |
|------|---------|-----|
| 开发 | `pnpm dev` 起 Harness + Vite proxy `/api` → 8799 | `localhost:5173` |
| Web 生产 | `botmaestro serve`：静态 `dist/` + API 同端口 | `http://127.0.0.1:8799` |
| Electron | 主进程 spawn Harness；`BrowserWindow` 加载同 URL 或 `file://`+代理 | macOS 13+ / Win10 x64 |
| 手机 | 电脑端 Relay Client 主动连 relay `:8790`（默认关闭，配对时启用） | uni-app，H5 `:5174` |

数据根目录：`~/.botmaestro/`（Windows：`%USERPROFILE%\.botmaestro\`）。

### 2.3 设计原则

1. **UI 只认统一事件**：任何引擎差异止于 Driver + 规范化层。
2. **Thread 是一等公民**：所有消息、审批、未读、SSE cursor 均绑定 `threadId`。
3. **Harness 无头**：可被 Electron、CLI、未来 daemon 复用。
4. **本机优先**：默认 loopback；密钥不进前端持久化（Web 会话内；Electron Keychain）。
5. **可恢复流式**：客户端断线重连带 `Last-Event-ID` / `since` 拉取 transcript 尾部重放。

---

## 3. 技术选型

| 层级 | 选型 | 理由 |
|------|------|------|
| 语言 | TypeScript 5.x 全栈 | 与 Node Harness、React 共享类型（事件、DTO） |
| 包管理 | pnpm workspace | 多包（`harness`、`drivers`、`ui`、`electron`） |
| Harness HTTP | Hono 或 Fastify | 轻量、原生 SSE、中间件清晰（推荐 **Hono**） |
| 持久化 v1 | JSON 元数据 + NDJSON transcript | PRD 已定；实现简单、易调试；SQLite 留作 P2 索引 |
| UI | React 19 + Vite + Tailwind（或沿用原型 CSS 变量） | 与 Electron 共用构建 |
| Markdown | `react-markdown` + `shiki` / `highlight.js` | 流式增量渲染需分段 stable key |
| 校验 | Zod | API body、RuntimeEvent、队长分派 schema |
| 测试 | Vitest（单元）+ 少量集成（Harness supertest） | Driver 用 recorded fixture |
| Electron | electron-vite 或 electron-builder + 独立 `desktop` 包 | 内嵌 Harness 子进程生命周期 |
| CLI 分发 | `npm pack` 全局 `botmaestro` bin | `serve` / `doctor`（探测引擎） |

---

## 4. Monorepo 结构

```
bot/
├── docs/
├── prototype/                 # 按当前桌面端和手机端反向对齐的静态页
├── apps/
│   └── mobile-uniapp/         # 手机指挥端
├── packages/
│   ├── protocol/              # RuntimeEvent、REST DTO、Zod schema
│   ├── harness/               # HTTP、TurnManager、Orchestrator、Broker、Store
│   ├── drivers/
│   │   ├── core/              # Driver SPI
│   │   ├── codex/
│   │   ├── cursor/
│   │   ├── codebuddy/
│   │   └── deepseek/          # 产品名 dsh，包名仍是 deepseek
│   ├── relay-server/          # 手机与电脑之间的信封转发
│   ├── ui/                    # React 应用，信息架构以这里为准
│   ├── cli/                   # botmaestro 命令行
│   └── desktop/               # Electron 主进程 + 打包
├── pnpm-workspace.yaml
└── package.json
```

**依赖方向**：`protocol` ← `drivers/*` ← `harness` ← `cli` / `ui` / `desktop`。UI 仅依赖 `protocol` 类型，不直接 import drivers。

---

## 5. 核心领域模型

### 5.1 标识

`sessionId` 生成时不含 `:`，因此 `threadId = sessionId`。transcript 文件为 `threads/<sessionId>.ndjson`。成员子 turn 与主会话共用这个 threadId，气泡用 `memberBotId` 区分。`memberSubThreadId()` 只作为 Driver 恢复的预留键，不单独落盘。

旧的 `botThreadId(channel, bot)` / `teamThreadId(...)` 仅供 `migrate-v06.ts` 找旧文件名。

### 5.2 实体（内存 + 磁盘）

| 实体 | 存储路径 | 字段摘要 |
|------|----------|----------|
| Workspace 设置 | `settings.json` | 全局 cwd、引擎路径、主题等。不含 API Key |
| Project | `projects.json` | id, name, sharedPrompt, cwd。无 botIds / teamIds |
| Session | `sessions.json` | id, projectId, targetType, targetId, name, pinned, archived, cwd?, extraPrompt? |
| Bot | `bots/<id>/meta.json` | name, engine, model, prompt, cwd, skillIds, mcpServerIds |
| Team | `teams/<id>/meta.json` | name, captainBotId, memberBotIds[] |
| Skill | `skills.json` | 本机目录登记。不复制 SKILL.md |
| MCP | `mcp-servers.json` | stdio 或 http。环境变量值不进 relay |
| Transcript | `threads/<sessionId>.ndjson` | append-only |

若数据目录里仍有 `channels.json`，启动时迁移为 projects + sessions，不双写旧路由。

### 5.3 有效上下文（Turn 构造）

| 对话对象 | `botId` | `cwd` | `system` 拼接 |
|----------|---------|-------|----------------|
| Bot 会话 | `session.targetId` | `session.cwd ?? project.cwd ?? bot.cwd` | `bot.prompt` + `project.sharedPrompt` + `session.extraPrompt` + Bot 勾选的技能 + 本条消息引入的技能 |
| 小队用户消息 | `team.captainBotId` | `session.cwd ?? project.cwd ?? captain.cwd` | 编排说明 + captain + project + extra + 技能 |
| 成员子 turn | `memberBotId` | 同上 | `assignmentBrief` + member + project |

### 5.4 并发与一致性

- 同一 `sessionId` **最多一个 active turn**（忙碌时 409）。
- 不同会话可并行。
- 每个 transcript 文件串行追加。
- 删 Bot：仍被小队引用则 `REFERENCED`；否则级联删除其会话。删项目级联其会话，最后一个项目返回 `LAST_PROJECT`。

---

## 6. Runtime 事件协议

### 6.1 信封格式（SSE）

```
event: runtime
id: <monotonic-seq-or-ulid>
data: {"v":1,"type":"message.delta",...}
```

客户端：

- 订阅：`GET /sessions/:sessionId/events`
- 重连：带 `Last-Event-ID`；服务端从 transcript + 内存 ring buffer 重放（buffer 默认 5min / 512 条）。

### 6.2 事件类型（最小集 + 扩展）

与 PRD §5.3 对齐，在 `packages/protocol/src/events.ts` 用 discriminated union：

| type | 关键字段 |
|------|----------|
| `turn.started` | `turnId`, `threadId`, `botId`, `teamId?`, `role?` |
| `message.delta` | `turnId`, `delta`, `memberBotId?` |
| `tool.invoked` | `turnId`, `toolName`, `summary` |
| `approval.required` | `approvalId`, `kind`, `payload`（cmd / path / diffSummary） |
| `approval.resolved` | `approvalId`, `decision` |
| `turn.completed` | `turnId` |
| `turn.failed` | `turnId`, `code`, `messageZh` |
| `engine.unavailable` | `engine`, `reason` |
| `team.member.assigned` | `memberBotId`, `brief` |
| `team.member.started` / `.completed` | `memberBotId`, `turnId` |
| `team.orchestration.completed` | `teamId` |

**规则**：所有事件写入 NDJSON（含 `sseId`），便于导出与调试。

### 6.3 审批闭环

```
CLI tool 请求
  → Driver 解析为 approval.required
  → Broker 注册 pending（scope: threadId + turnId）
  → SSE 推送到 UI
  → POST /approvals/:id { decision: allow_once | allow_dir | deny }
  → Broker 唤醒 Driver 等待的 Promise
  → approval.resolved + CLI 继续或取消
```

- 默认 **5 分钟超时 → deny**（`setTimeout` + 取消子进程 turn）。
- `allow_dir`：Broker 本地规则表 `~/.botmaestro/approval-rules.json`（路径前缀匹配）。
- 小队：审批始终挂在 **队长 turnId**；成员子 turn 审批单独 `approvalId`，UI 可聚合到同 thread 时间线。

---

## 7. Driver 层设计

### 7.1 SPI

定义在 `packages/drivers/core/src/spi.ts`。`EngineDriver.engine` 是 `EngineId`（cursor、codex、codebuddy、deepseek、devin、claude、opencode、kiro、copilot、qoder、qodercn、grok、gemini）。每个驱动实现 `probe`、`startTurn`、`interrupt`、`respondApproval`，可选 `listModels`。

`TurnContext` 带 `projectId`（不再叫 `channelId`）、`model`、`system`、`userMessage`、`cwd`、`images` / `imagePaths`、`history`、`mcpServers`、`mcpConfigDir`。技能正文由 Harness 拼进 `system`。dsh、Devin、OpenCode、Kiro、Grok、Gemini 驱动不读 BotMaestro 注入的 `mcpServers`（无单次覆盖参数）；Copilot / Qoder / Qoder CN 经各自 overlay 文件注入。

### 7.2 子进程与背压

- **每个 active turn 一个 child process**（或厂商推荐的 long-lived session，若 CLI 支持 multiplex）。
- stdout 按行或 NDJSON 分帧解析；解析器状态机放在各 `drivers/*`。
- stderr 仅日志；非零 exit → `turn.failed`。
- `interrupt`：SIGTERM → 2s 后 SIGKILL；Orchestrator 级联取消成员 turn（见 §8.3）。

### 7.3 引擎适配

当前七引擎的探测、参数和 MCP 注入以 [engines/README.md](./engines/README.md) 为准。下面是 M1–M2 锁定 Codex / Cursor / CodeBuddy 时的记录。

| 引擎 | 探测 | 流协议（调研后固化） | MVP 降级 |
|------|------|----------------------|----------|
| Codex | `codex --version` | `codex exec --json` JSONL | 无 CLI → `engine.unavailable` |
| Cursor Agent | `agent --version` | `agent -p --output-format stream-json` | 同左 |
| CodeBuddy | `codebuddy -V` | `codebuddy -p --output-format stream-json` | 同左 |
| Devin | `devin --version` | `devin --print`（最终回答纯文本） | 同左 |
| Claude Code | `claude --version` | `claude -p --output-format stream-json --verbose`（NDJSON，`result` 行收尾） | 同左 |
| OpenCode | `opencode --version` | `opencode run --format json`（NDJSON 事件流，进程退出即完成） | 同左 |
| Kiro | `kiro-cli --version` + `whoami` | `kiro-cli chat --v3 --no-interactive --output-format stream-json`（ACP 事件流：runStarted / sessionUpdate / runFinished / runError） | 同左 |
| GitHub Copilot | `copilot --version` | `copilot -p --output-format json`（JSONL：assistant.message_delta / tool.execution_* / result） | 同左 |
| Qoder | `qoder --version` + `status -o json` | `qoder -p --output-format stream-json`（NDJSON，`result` 行收尾） | 同左 |
| Qoder CN | `qodercn --version` + `status -o json` | `qodercn -p --output-format stream-json`（同 Qoder） | 同左 |
| Grok Build | `grok --version` | `grok -p --output-format streaming-json`（NDJSON，schema 未公开，进程退出即完成） | 同左 |
| Gemini CLI | `gemini --version` | `gemini -p --output-format stream-json`（init / message / tool_use / tool_result / error，`result` 收尾） | 同左 |

**Adapter 输出**：统一映射到 `message.delta` / `tool.invoked` / `approval.required`。引擎特有字段放 `raw`（可选，默认不转发 UI）。

### 7.4 M1 里程碑建议

**先单引擎 Codex 打通全链路**（PRD M1）：Probe → Turn → SSE → 审批 → NDJSON。Cursor / CodeBuddy 在 M2 按同一 SPI 并行开发。

---

## 8. Team Orchestrator

### 8.1 状态机

```
Idle
  → UserMessage → CaptainTurnRunning
  → CaptainTurnRunning → ParseAssignments
  → ParseAssignments → (none) Completed
  → ParseAssignments → MemberTurnsRunning (serial)
  → MemberTurnsRunning → (optional) CaptainSummaryTurn
  → Completed → Idle
```

### 8.2 队长分派协议（OQ-6 建议方案）

v1 采用 **JSON 代码块**，便于 Zod 校验、失败可降级：

队长在回复末尾输出（或仅输出）：

````markdown
```botmaestro-assignments
{
  "version": 1,
  "assignments": [
    { "memberBotId": "review", "brief": "只读审查 harness 权限模块，列出 P0 风险" },
    { "memberBotId": "docs", "brief": "根据评审结论更新 PRD 审批章节" }
  ],
  "summarize": true
}
```
````

解析规则：

1. 正则提取 fenced block `botmaestro-assignments`；失败则 **仅展示队长全文**，不唤起成员（P1 可配置严格模式报错）。
2. `assignments[].memberBotId` 必须在 `team.memberBotIds` 内。
3. 串行 `for await` 启动成员 turn；每成员事件带 `memberBotId` 写入小队 transcript。

`teamOrchestrationPrompt(team)` 模板内嵌上述格式说明与成员名册（PRD §4.4.3）。

### 8.3 失败与中断（OQ-7 建议）

| 场景 | 策略 |
|------|------|
| 成员 turn 失败 | **跳过并标注**：推送 `turn.failed` + 文本气泡「成员 X 失败：…」，继续下一成员 |
| 用户点停止 | 中断队长 turn；若已在成员阶段，级联 `interrupt` 当前成员 |
| 队长分派解析失败 | 不启动成员；`team.orchestration.completed` 仍触发 |

### 8.4 汇总 turn（可选 P1）

`assignments.summarize === true` 且全部成员结束后，自动再 `startTurn` 队长，`userMessage` 为结构化成员结果摘要（Harness 生成，非用户可见输入）。

---

## 9. HTTP API（Harness）

与 PRD §8 对齐，补充实现细节。

### 9.1 资源类

| Method | Path | 说明 |
|--------|------|------|
| GET | `/health` | `{ ok, version, engines: ProbeResult[] }` |
| GET/POST/PATCH/DELETE | `/projects`, `/projects/:id` | 项目 CRUD；删最后一个 → `LAST_PROJECT` |
| GET/POST | `/projects/:id/sessions` | 会话列表 / 新建 |
| GET/PATCH/DELETE | `/sessions/:sessionId` | 会话；发消息与 SSE 也挂在这里 |
| POST | `/sessions/:sessionId/messages` | Bot 与小队同一入口。202 `{ turnId, threadId }` |
| GET | `/sessions/:sessionId/events` | SSE |
| GET/POST/PATCH/DELETE | `/bots`, `/bots/:id` | 全局 Bot；`GET .../impact` |
| GET/POST/DELETE | `/skills`, `/skills/:id` | 只登记目录，删除不删文件 |
| GET/POST/PATCH/DELETE | `/mcp-servers`, `/mcp-servers/:id` | 环境变量值留在本机 |
| GET/POST/PATCH/DELETE | `/teams`, `/teams/:id` | 全局 Team；`GET .../impact` |
| POST | `/turns/:turnId/interrupt` | 停止 |
| POST | `/approvals/:id` | `{ decision }`：桌面 `allow_once` / `allow_dir` / `deny`；手机 RPC 只有前两者里的 `allow_once` 与 `deny` |
| GET/PATCH | `/settings` | 全局设置 |
| GET/PUT/POST | `/relay/status`、`/relay/url`、`/relay/pairing-code` | 远程指挥。默认关闭，配对时启用 |
| GET | `/engines/status`、`/engines/:id/models` | 探测与模型目录 |
| GET/DELETE | `/transcripts/:threadId` | threadId = sessionId |

### 9.2 错误模型

```json
{ "error": { "code": "ENGINE_UNAVAILABLE", "message": "未检测到 Codex CLI..." } }
```

HTTP 4xx/5xx + 中文 `message`；UI 统一 toast / 内联。

### 9.3 CORS

仅允许 `127.0.0.1` / `localhost` 源；生产 Web 与 API 同域无 CORS 问题。

---

## 10. 前端架构

### 10.1 与原型关系

- **信息架构**以 `packages/ui` 为准：项目树、会话、设置弹窗八个 Tab（账号、同步、远程指挥、Bot、小队、技能、MCP、引擎密钥）。`prototype/` 按这套界面和手机端反向对齐，供对照，不再驱动实现。
- **状态**：Harness 为真相源。UI 用 `useWorkspace` / `useHarnessChat`，选中项是 `activeProjectId` 与 `activeSessionId`。
- 详情面板与顶部上下文条默认收起。主题默认深色。

### 10.2 状态划分

| 状态 | 位置 |
|------|------|
| projects / sessions / bots / teams | Harness + `useWorkspace` |
| 当前项目与会话 | UI store（`activeProjectId` / `activeSessionId`） |
| 流式文本缓冲 | 按 `turnId` 的 Map，completed 后清入 transcript |
| Harness 连接 | `/health` 轮询 + 顶栏指示 |

### 10.3 SSE 客户端

- 每个活跃会话 **一个 EventSource**；切换联系人关闭旧连接。
- `message.delta` 追加到当前 assistant 气泡；`approval.required` 插入内联卡片组件。
- 小队：根据 `memberBotId` / `teamMeta` 渲染「队长」「成员回报」样式（对齐原型）。

### 10.4 性能

- 虚拟列表（长会话）；Markdown 增量解析节流（`requestAnimationFrame`）。
- 首屏：`GET /projects/:id/sessions` + `GET /transcripts/:sessionId`，再挂 SSE。

---

## 11. Electron 桌面

### 11.1 进程模型

```
Main Process
  ├── spawn Harness (node packages/harness/dist/index.js)
  ├── waitForPort(8799)
  ├── createWindow → loadURL(http://127.0.0.1:8799)
  └── app.quit → kill Harness

Renderer
  └── 与 Web 相同 React（contextIsolation: true, nodeIntegration: false）
```

### 11.2 单实例与生命周期

- `requestSingleInstanceLock()`；二次启动 `focus` 主窗口。
- Harness 崩溃：托盘/对话框提示 + 一键重启子进程（P1）。

### 11.3 密钥

- 引擎需 API Key 时：`safeStorage` / Keychain；通过 **preload 暴露受限 IPC**，不写入 `settings.json` 明文。

---

## 12. 安全与合规

| 项 | 措施 |
|----|------|
| 网络暴露 | `host: 127.0.0.1` 绑定；拒绝 `0.0.0.0` 默认 |
| 路径穿越 | cwd、审批路径 `realpath` + 白名单工作区（可选设置） |
| 命令注入 | 审批展示原文；Broker 不传 shell 拼接给用户不可见通道 |
| CSP | Vite 生产构建为模块化哈希资源、无 inline script；UI 首屏不拉第三方字体/脚本。Electron `webSecurity: true`（`contextIsolation` / 无 `nodeIntegration`）。完整 meta CSP 头未强制下发（M4 仅对齐既有加固，不做大重构） |
| 依赖 | `pnpm audit` CI；Driver 子进程无 shell: true（`spawn(cmd, args, { shell: false })`） |

---

## 13. 可观测性与运维

- 日志：`~/.botmaestro/logs/harness-YYYY-MM-DD.log`（pino，级别可配）。
- `botmaestro doctor`：探测四引擎、端口占用、数据目录可写。
- 崩溃：可选本地 dump（默认关，PRD 隐私）。

---

## 14. 测试策略

| 层级 | 内容 |
|------|------|
| protocol | Zod schema 快照、threadId 单元测试 |
| Broker | 超时 deny、allow_dir 规则 |
| Orchestrator | 分派 JSON 解析 fixture；成员失败跳过 |
| Driver | 录制 stdout fixture → 事件序列快照 |
| Harness API | supertest：频道删除约束、并行 turn |
| UI | 关键流 Playwright（可选 M4） |

---

## 15. 实施计划（对齐 PRD §9）

### M0（1 周）— 本阶段收尾

- [x] PRD + 原型
- [x] `packages/protocol`：事件表 + Zod + OpenAPI 草案
- [x] 锁定 OQ-1：三 CLI 非交互参数样例文档 `docs/engines/*.md`（stdout fixture 录制留 S2）

### M1（2 周）— 纵向切片

1. Harness 骨架：health、单 Bot POST message、SSE、NDJSON
2. Codex Driver + PermissionBroker（mock approval）
3. React 最小聊天页（单频道单 Bot）
4. `botmaestro serve` 本地可玩

**门禁**：10 轮连续对话；interrupt 有效；transcript 重启可载。

### M2（2 周）— 产品形态

1. Channel / Team CRUD + roster + Thread 隔离
2. 三 Driver 并行；审批审计落盘
3. UI 三栏迁移原型；审批卡片；多 Bot 并行
4. TeamOrchestrator + 分派 JSON（成员串行）

**门禁**：PRD §10 成功指标脚本化用例（人工清单）。

### M3（1 周）— 桌面

1. Electron 打包 mac/win
2. 密钥 Keychain
3. Win 托盘 P1

### M4（1 周）— 打磨

文档、内测、性能与 a11y 扫尾。

### M5（3–4 周）— 账号与云端同步（G9–G11）

1. Account 服务 + Harness Sync Client（见 §19）
2. 可同步元数据增量推拉；冲突 LWW
3. 设置页登录 / 同步策略 / 删除云端数据
4. 双设备验收（PRD §10 v1.x 项）

**门禁**：同账号第二台设备 5 分钟内阵容一致；transcript 按策略可拉；关闭同步后本机不受影响。

---

## 16. 风险与缓解

| 风险 | 影响 | 缓解 |
|------|------|------|
| CLI 协议变更 | Driver 失效 | 版本探测 + Adapter 版本分支；fixture 测试 |
| 流式解析 bug | 消息错乱 | 按 turnId 隔离解析器实例 |
| NDJSON 过大 | 磁盘与加载慢 | P2：归档/compaction；首屏分页 |
| 队长分派不可靠 | 小队价值打折 | 严格 prompt + schema；M2 后可选手动「重试分派」 |
| 多 turn 资源 | CPU/内存 | 并发上限配置（默认 4）；队列提示 |

---

## 17. 开放问题（技术侧结论建议）

| # | 建议 |
|----|------|
| OQ-1 | M0 输出各引擎最小可复制命令 + stdout 样例 50 行 |
| OQ-4 | v1 固定拼接顺序，不在 UI 提示冲突 |
| OQ-6 | 采用 `botmaestro-assignments` JSON fenced block（§8.2） |
| OQ-7 | 成员失败跳过 + 标注；用户停止级联中断 |
| OQ-8 | v1 强制串行；配置项 `maxParallelMemberTurns` 默认 1，M3 再开并行 |
| OQ-9 | **默认**：邮箱 + 密码（验证码流程可占位）；OAuth / 手机号标后续迭代（§19.3） |
| OQ-10 | **默认**：冲突 **LWW**（按实体 `updatedAt` / 版本号取较新者）；不做手动三方合并 |
| OQ-11 | **默认**：传输 TLS；transcript **可选**客户端加密，**默认关**（§19.5） |
| OQ-12 | **默认**：本机可替换的 mock / local Sync 后端，或文档化 BaaS 接口形状；**不绑死厂商**（§19.6） |

---

## 18. 附录

### 18.1 默认种子数据

与 PRD §4.3.3、原型 `DEFAULT_*` 一致；首次 `botmaestro serve` 若数据目录为空则写入种子。

### 18.2 相关文档

- [PRD.md](./PRD.md)（§4.10 账号与同步）
- [SERVER.md](./SERVER.md)（§6.4 Sync Client 草案路由）
- [M0-STATUS.md](./M0-STATUS.md)
- [prototype/README.md](../prototype/README.md)

### 18.3 队长编排 Prompt 占位（Harness 内置）

```text
你是小队「{team.name}」的队长 Bot「{captain.name}」。
成员（仅由你分派唤醒，用户不会直接 @ 成员）：
{memberLines}

职责：理解用户任务 → 拆解 → 用 botmaestro-assignments JSON 块分派 → 汇总成员结果后回复用户。
约束：遵守项目指令；mock driver 的命令与写文件走审批卡片。真实 CLI 遵守该 CLI 自己的权限模式。
```

---

## 19. 账号与云端同步（v1.x · G9–G11）

对齐 PRD 的账号与同步目标。Harness 已提供本机 mock：`/account/*` 与 `/sync/*`。未登录时项目和会话路径与登录前一致。生产 remote 后端仍是部署选项，不是默认。

### 19.1 进程边界

```
┌──────────────────────────────┐     TLS      ┌─────────────────────────────┐
│ 本机 Harness（对话真相源）      │────────────▶│ Account + Sync 后端           │
│  · Chat / Turn / Driver CLI  │  Sync Client │  · 注册/登录/会话令牌         │
│  · PermissionBroker（本机）  │◀────────────│  · Workspace 元数据 / 可选    │
│  · 密钥、审批审计（禁上云）    │   pull/push │    transcript 对象存储       │
└──────────────────────────────┘              └─────────────────────────────┘
```

| 进程 / 组件 | 职责 | 不负责 |
|-------------|------|--------|
| **Harness** | 对话、CLI、审批；内嵌 **Sync Client**（登录后后台推拉） | 公网多租户认证实现细节；替代云端存储 |
| **UI** | 登录 / 同步策略 / 状态展示；调用 Harness 暴露的 Account/Sync 代理或直连 Account API | 自行持有云端写路径绕过 Harness |
| **Account + Sync 后端** | 用户账号、设备会话、可同步实体的版本化存储 | 引擎执行、审批、本机路径访问 |

原则：

1. **Harness 仍是对话真相源**；同步为后台任务，不阻塞 `POST .../messages`。
2. 未登录 / 暂停同步时，行为与 v1.0 本机模式完全一致。
3. Driver、小队编排、审批审计逻辑 **不因 M5 改动**；仅增加 Sync Client 旁路读/写磁盘上的可同步文件。

DTO / OpenAPI 草案字段见 `@botmaestro/protocol`（`LoginRequest`、`Session`、`SyncStatus`、`SyncPolicy` 等）；Harness 路由落地前 schemas 已入 `openapi.json`，路径表见 [SERVER.md](./SERVER.md) §6.4。

### 19.2 数据分类

| 分类 | 内容（示例） | 默认同步 |
|------|--------------|----------|
| **可同步** | `projects.json`、`sessions.json`、Bot/Team `meta.json`（未读、置顶、归档在会话上） | 是 |
| **可选同步** | 会话 transcript（NDJSON） | 按用户 `SyncPolicy.transcript`（`off` / `selected` / `all`） |
| **禁止同步** | 引擎 API Key / Keychain、CLI 路径、`approval` 审计、本机绝对路径敏感扩展、Harness 进程配置中的密钥 | **永不** |

首登新设备：拉取云端可同步元数据，与本机合并；冲突走 §19.4。用户可在设置中暂停同步、全量导出、删除云端数据（保留本机副本）。

### 19.3 账号（OQ-9）

| 项 | v1.x 默认 |
|----|-----------|
| 注册 / 登录 | **邮箱 + 密码**；验证码流程可先占位（同一 DTO 预留 `code` 字段） |
| 会话 | access + refresh token；退出清除本机会话令牌 |
| 后续 | OAuth、手机号登录标 P2，不挡 M5 门禁 |
| 离线 | 未登录可用本机 Workspace（G9 兼容） |

### 19.4 冲突（OQ-10）

- **默认：最后写入胜（LWW）**：按实体 `updatedAt`（或单调 `revision`）取较新副本整实体覆盖。
- 不做字段级三方合并、不做手动冲突 UI（M5 范围外）。
- Sync Client 推送前带条件版本；若云端更新，先 pull 再决定 push。

### 19.5 传输与加密（OQ-11）

| 层 | 默认 |
|----|------|
| 传输 | **TLS 1.2+**（生产 / `sync.mode=remote`）；本机 **mock** 后端走共享目录或明文 loopback，**仅开发与双 dataDir 验收**，不得当作生产传输 |
| 服务端静态加密 | 后端职责（密钥管理由部署方配置；mock 落盘 `workspace.json` mode `0600`，不替代生产 KMS） |
| transcript 客户端加密 | **可选，默认关闭**（`SyncPolicy.clientEncryptTranscript`）；开启后仅 AES-256-GCM 密文上云；密钥本机 `dataDir/sync/client-encrypt.key`（或 `BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY` 供双设备同钥验收）；丢密钥 / 钥不一致则他机无法解密 |

验收门禁：`pnpm m5:gate`（双 dataDir 阵容一致、暂停/删云端、transcript 开+加密路径）。人工步骤见 [INTERNAL-TEST.md](./INTERNAL-TEST.md)「M5 双设备」。

### 19.6 部署（OQ-12）

M5 **不绑死**某一 BaaS 厂商。默认交付路径二选一（实现期择一，接口形状保持一致）：

1. **本机可替换的 mock / local Sync 后端**（同机共享 `BOTMAESTRO_SYNC_MOCK_DIR`，实现 Account + Sync OpenAPI 子集；账号 `users.json` 与云端 workspace 同根，便于双设备/双 dataDir 验收）；
2. **文档化 HTTP 接口**（与 `protocol` Zod / OpenAPI schemas 对齐），由自建或托管 BaaS 适配；**生产必须 HTTPS / TLS 1.2+**。

Harness 通过配置项（如 `sync.baseUrl`、`sync.mode=mock|remote`）切换；UI 与 Sync Client 只依赖稳定 DTO。

| 环境变量 | 说明 |
|----------|------|
| `BOTMAESTRO_SYNC_MODE` | `mock`（默认）或 `remote` |
| `BOTMAESTRO_SYNC_MOCK_DIR` | mock 云端根（默认 `~/.botmaestro-sync-mock`）；两 dataDir 共用即可模拟设备 A/B |
| `BOTMAESTRO_SYNC_BASE_URL` | remote 预留；须为 `https://`（TLS） |
| `BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY` | 可选；32 字节 key 的 base64/hex，双设备同钥拉密文 transcript |

### 19.7 设置页与未登录路径

- 设置页展示「账号登录」「同步」：上次同步时间、失败重试、暂停同步、删除云端数据（保留本机）；控件对齐 `SettingsModal`。
- 未登录 / 暂停同步：不发起 Sync。项目、Bot、会话的本机路径保持可用。

---

*本文档随实现迭代；API 或事件 breaking change 须同步 bump `protocol` 包版本与迁移说明。*