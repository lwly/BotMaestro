# BotMaestro 增量技术方案：项目（Project）与聊天会话（Session）

| 字段 | 内容 |
|------|------|
| 基线版本 | TECH.md v0.2 / SERVER.md v0.1（对应 PRD v0.5） |
| 本文档版本 | **v0.3 增量**（对齐 PRD v0.6 增量，仅描述变更） |
| 日期 | 2026-11-24 |
| 状态 | 设计定稿 · 待实施 |
| 已拍板决策 | OQ-N1 静默自动迁移（备份先行 + 幂等标记）；OQ-N2 一会话一对象；OQ-N3 Session 升为一等实体、threadId = sessionId；OQ-N9 删 Bot/小队级联删会话 + 二次确认列影响数；OQ-N10 云端同步 DTO 同步更名 |
| 实际代码基线 | 已核对 `packages/harness/src`、`packages/ui/src`、`packages/protocol/src`、`packages/drivers` 真实结构（与 PRD §2.2 的差异见 §1.4） |

---

## 1. 实现方案与框架决策

### 1.1 总体策略

本轮是**破坏性重构 + 一次性数据迁移**，无新增第三方依赖、无新增框架。改动沿依赖方向推进：`protocol`（类型/契约）→ `harness`（持久化 + 迁移 → 服务 + 路由）→ `ui`（api 层 → 状态层 → 组件层）。`packages/drivers` **零代码改动**（仅 `driver-core` SPI 一个字段改名，见 §1.5）。

核心取舍：

1. **不做 /channels 双跑兼容**。这是本机单人应用，UI 与 Harness 同版本发布，保留旧路由只会留下僵尸代码。旧路由**全部移除**，破坏性变更清单见 §3.4。
2. **threadId = sessionId**。`sessionId` 生成时即保证无 `:`（沿用 UI `newEntityId("sess")` 风格，服务端兜底校验），因此：
   - transcript 文件名 = `<sessionId>.ndjson`，`threadIdToFileStem()` 对无冒号 id 直接透传；
   - Driver SPI 的 `TurnContext.threadId`、SSE `Last-Event-ID`、审批 scope、`/transcripts/:threadId` 全部无需改语义，只换取值来源；
   - 成员子 turn 沿用 v0.5 **实际实现**（成员与主会话共用同一 threadId），`memberSubThreadId()` 仅作为 Driver 会话恢复的预留键（TECH §5.1 原语义），不落盘独立文件。
3. **迁移放在 Registry.load 之前、seed 之后**，独立模块 `persistence/migrate-v06.ts`，以 `meta.json.schemaVersion`（1→2）做幂等标记；任何写盘动作前先整目录备份。
4. **UI 三栏布局与消息渲染尽量不动**。`useHarnessChat`、`chat-items.ts`、`ApprovalCard`、`Markdown` 的对话内核不变，只把寻址从 `(channelId, contact)` 换成 `sessionId`；重点重写左栏（项目 → 会话两层）与新增「新建会话」「管理」两个入口组件。

### 1.2 数据模型变更（TS 类型定义）

```typescript
// ── packages/protocol/src/api.ts ──────────────────────────────────────

/** 项目（原 Channel；移除 botIds/teamIds 阵容字段） */
export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sharedPrompt: z.string().optional(),   // 文案改「项目指令」，字段名不变（避免无谓迁移）
  cwd: z.string().optional(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const TargetTypeSchema = z.enum(["bot", "team"]);
export type TargetType = z.infer<typeof TargetTypeSchema>;

/** 聊天会话（一级实体，取代 Thread） */
export const SessionMetaSchema = z.object({
  id: z.string().min(1),                 // 即 threadId；生成时禁含 ":"，服务端校验
  projectId: z.string().min(1),
  targetType: TargetTypeSchema,          // OQ-N2：一会话一对象
  targetId: z.string().min(1),           // botId 或 teamId（全局引用）
  name: z.string().min(1),               // 默认取对象名，可重命名（F-SS-01）
  createdAt: z.string(),                 // ISO 8601 UTC
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),  // P1 生效，字段先行
});
export type SessionMeta = z.infer<typeof SessionMetaSchema>;

// ── packages/protocol/src/resources.ts（重写）─────────────────────────

export const ProjectCreateSchema = ProjectSchema;                       // 含 id
export const ProjectPatchSchema = ProjectSchema.partial().omit({ id: true });

export const SessionCreateSchema = SessionMetaSchema.omit({
  id: true, createdAt: true, pinned: true, archived: true,
});                      // { projectId, targetType, targetId, name? }；name 缺省服务端取对象名
export const SessionPatchSchema = z.object({
  name: z.string().min(1).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
});

/** 会话列表项（取代 ChannelRoster 的 bots/teams 分区） */
export const SessionSummarySchema = z.object({
  session: SessionMetaSchema,
  target: z.union([BotMetaSchema, TeamMetaSchema]),  // 按 targetType 内联对象，UI 免二次查
  preview: z.string().nullable(),
  unread: z.number().int().nonnegative(),
  approvalPending: z.boolean(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

/** 删除 Bot/小队前的二次确认数据（OQ-N9） */
export const TargetImpactSchema = z.object({
  targetType: TargetTypeSchema,
  targetId: z.string(),
  sessionCount: z.number().int().nonnegative(),
});
```

删除类型：`Channel`、`ChannelSchema`、`ChannelCreate/PatchSchema`、`ChannelRoster`、`RosterBotEntry`、`RosterTeamEntry`、`rosterThreadId`、`rosterTeamThreadId`、`botThreadId()`、`teamThreadId()`（后两个保留为 `@deprecated` 迁移专用工具，供 `migrate-v06.ts` 计算旧文件名）。

### 1.3 键空间调整（registry / json-store / transcript）

| 磁盘路径 | v0.5（现状，已核实） | v0.6 | 说明 |
|----------|---------------------|------|------|
| `channels.json` | `Channel[]`（含 `botIds[]`、`teamIds[]`） | **删除** → `projects.json` | 迁移：剥掉阵容字段改名落盘 |
| `projects.json` | — | `Project[]` | Registry 常驻内存 |
| `sessions.json` | — | `SessionMeta[]` | 新增；会话唯一索引（取代 PRD 设想的 threads/index.json） |
| `bots/<id>/meta.json` | 无 threads 索引（PRD §2.2 描述与实际不符，实际代码没有） | 不变 | 全局资源，无结构性改动 |
| `teams/<id>/meta.json` | 同上 | 不变 | 同上 |
| `threads/<stem>.ndjson` | `threadIdToFileStem(threadId)`（`c:b` → `c_b`；`team:c:t` → `team_c_t`） | `<sessionId>.ndjson`（sessionId 无冒号直透）+ `<sessionId>_member_<botId>.ndjson`（预留） | 迁移时重命名继承（OQ-N1） |
| `meta.json` | `{ schemaVersion: 1 }` | `{ schemaVersion: 2 }` | 幂等迁移标记 |
| `~/.botmaestro/backup-v0.5/` | — | 迁移前整目录备份 | OQ-N1 P0 |

**Registry 变更**（`domain/registry.ts`）：

- `channels: Channel[]` → `projects: Project[]`；新增 `sessions: SessionMeta[]`。
- 新增：`listSessionsByProject(projectId)`、`requireSession(sessionId)`、`requireProject(projectId)`、`sessionsReferencingTarget(targetType, targetId)`（级联确认与级联删除用）。
- 删除：`assertBotOnChannel` / `assertTeamOnChannel` / `addBotToChannel` / `removeBotFromChannel` / `addTeamToChannel` / `removeTeamFromChannel`（阵容概念取消）。
- `deleteProject`：保留「至少 1 个项目」约束（错误码更名 `LAST_PROJECT`），级联删除其下全部会话 + transcript 文件。
- `deleteBot` / `deleteTeam`（OQ-N9）：小队引用校验保留；**新增级联**——删除引用该对象的所有会话及其 transcript（`sessionsReferencingTarget` → 逐个删 session + `transcripts.clear(sessionId)`）。
- `createSession`：校验 `projectId` 存在、`targetId` 存在（bot/team 二选一）、sessionId 唯一且无 `:`。

### 1.4 与 PRD §2.2 的两处事实修正

1. PRD 称 Bot/Team meta 含 `threads{channelId}` 索引——**实际代码没有**（v0.5 由 channels.json 的阵容字段 + roster 接口动态推导）。因此迁移无需清理 meta 内索引，删字段动作只发生在 `channels.json`。
2. PRD 称成员子 turn threadId 为独立键——**实际实现成员 turn 与小队主 thread 共用同一 threadId**。本轮保持现状（成员事件写入会话 transcript、`memberBotId` 区分渲染），`memberSubThreadId()` 仅预留。

### 1.5 兼容策略

| 层 | 策略 |
|----|------|
| Driver SPI | `drivers/*` 对 `threadId` 完全不透明透传（已核实三个 driver 仅在事件里回填 `ctx.threadId`），**零改动**。唯一变更：`driver-core/src/spi.ts` 的 `TurnContext.channelId` → `projectId`（grep 证实 drivers 无引用，仅 cursor/codebuddy 两个 probe 测试夹具需同步改名） |
| SSE | 事件信封、`runtime` 事件名、`since`/`Last-Event-ID` 补发、15s ping 全部不变；订阅地址改为 `/sessions/:sessionId/events` |
| 审批 / 中断 | `/approvals/:id`、`/turns/:turnId/interrupt` 契约不变 |
| 云端同步（OQ-N10） | 实体 kind `channel` → `project`、新增 `session`；`sanitizeProject` 继续剥 `cwd`；`SessionMeta` 无敏感字段可整体上云。mock 云端里旧 `channel` 实体**不迁移**（开发期数据，重置即可），`sync-client.ts` pull 遇到旧 kind 忽略并计 skipped |
| 旧 /channels API | 破坏性移除，不做 shim（理由见 §1.1） |

### 1.6 Turn 上下文构造（P0）

`domain/turn-context.ts` 重写为按 session 构造，拼接顺序不变：

```text
Bot 会话:   cwd = project.cwd ?? bot.cwd ?? process.cwd()
            system = bot.prompt + project.sharedPrompt
            threadId = sessionId

小队会话:   captain = team.captainBotId（用户入口仍是队长）
            cwd = project.cwd ?? captain.cwd ?? process.cwd()
            system = TEAM_CAPTAIN_HINT + captain.prompt + project.sharedPrompt
            threadId = sessionId
```

P1 的 `session.cwd` / `sessionPrompt` 覆盖**不在本轮实现**（`SessionMetaSchema` 也不预留这两个字段，避免死代码；F-SS-03/04 落地时再加）。

---

## 2. 文件清单

> 标注：🆕 新增 / ✏️ 修改 / 🔀 重命名（旧文件删除）/ ❌ 删除

### packages/protocol

| 文件 | 操作 | 内容 |
|------|------|------|
| `src/api.ts` | ✏️ | `ChannelSchema` → `ProjectSchema`；新增 `TargetTypeSchema`、`SessionMetaSchema` |
| `src/resources.ts` | ✏️（重写） | Project/Session CRUD schema、`SessionSummarySchema`、`TargetImpactSchema`；删除 Channel/Roster 系列 |
| `src/ids.ts` | ✏️ | 新增 `assertValidSessionId()`、`memberSubThreadId()`；`botThreadId`/`teamThreadId` 标 `@deprecated` 仅供迁移；`threadIdToFileStem` 去掉 `team:` 特判（保留 `:member:` 分支） |
| `src/errors.ts` | ✏️ | `LAST_CHANNEL` → `LAST_PROJECT`；错误码清单同步 |
| `src/index.ts` | ✏️ | 导出调整 |
| `src/events.ts` | — | 不变（`threadId` 字段语义不变） |
| `openapi/openapi.harness-routes.test.ts`、`openapi.zod-alignment.test.ts` | ✏️ | 路由表与 schema 对齐更新 |
| `src/ids.test.ts` | ✏️ | sessionId 直透 / member stem 用例 |

### packages/harness

| 文件 | 操作 | 内容 |
|------|------|------|
| `persistence/migrate-v06.ts` | 🆕 | 一次性迁移：备份 → projects.json/sessions.json 生成 → transcript 重命名 → schemaVersion=2；失败进只读恢复模式 |
| `persistence/seed.ts` | ✏️ | 种子改为默认项目 + 默认会话；`meta.json` 写 `schemaVersion: 2` |
| `domain/registry.ts` | ✏️ | §1.3 全部变更；级联删除；`SESSION_ID_RE` 校验 |
| `domain/turn-context.ts` | ✏️ | `buildBotSessionTurnContext` / `buildTeamSessionTurnContext` / `buildMemberTurnContext` / `buildCaptainSummaryTurnContext` 按 session 构造 |
| `services/channel-service.ts` | 🔀 | → `services/project-service.ts`（项目 CRUD + `sessions(projectId): SessionSummary[]`，取代 roster） |
| `services/session-service.ts` | 🆕 | createSession（默认名、落盘）、patchSession、deleteSession（清 transcript）、impact(targetType, targetId) |
| `services/bot-service.ts` / `services/team-service.ts` | ✏️ | 透传级联删除结果；新增 `impact()` 查询 |
| `services/chat-service.ts` | ✏️ | `sendBotMessage/sendTeamMessage` → `sendMessage(sessionId, body)`（按 session.targetType 分派） |
| `runtime/team-orchestrator.ts` | ✏️ | `runTeamTurn(session, text, images)`；threadId = sessionId |
| `http/routes/channels.ts` | 🔀 | → `http/routes/projects.ts`（`/projects`、`/projects/:projectId/sessions`） |
| `http/routes/sessions.ts` | 🆕 | `/sessions/:sessionId`（GET/PATCH/DELETE）、`/sessions/:sessionId/messages`、`/sessions/:sessionId/events`、`/sessions/:sessionId/transcript`（或沿用 `/transcripts/:sessionId`，见 §3.1 注） |
| `http/routes/bots.ts` / `http/routes/teams.ts` | ✏️ | 新增 `GET /bots/:botId/impact`、`GET /teams/:teamId/impact` |
| `http/routes/messages.ts` | ❌ | 并入 `routes/sessions.ts`（旧双路由无存在意义） |
| `http/routes/events.ts` | ✏️ | SSE 改 `/sessions/:sessionId/events`；`/transcripts/:threadId` 保留（threadId=sessionId） |
| `http/server.ts` | ✏️ | 路由装配更新 |
| `app-context.ts` | ✏️ | `channels` → `projects`、新增 `sessions` 服务注入 |
| `main.ts` | ✏️ | 启动序：seed → `migrateV06()` → Registry.load；捕获 MigrationError 走只读恢复模式提示 |
| `http/openapi-document.ts` | ✏️ | 路由表同步 |
| `test/*.test.ts` | ✏️ | 见任务 T04 |

### packages/drivers

| 文件 | 操作 | 内容 |
|------|------|------|
| `core/src/spi.ts` | ✏️ | `TurnContext.channelId` → `projectId` |
| `cursor/test/probe.test.ts`、`codebuddy/test/probe.test.ts` | ✏️ | 夹具字段改名 |
| 其余 drivers 源码 | — | **零改动** |

### packages/ui

| 文件 | 操作 | 内容 |
|------|------|------|
| `src/api.ts` | ✏️（重写资源段） | `fetchProjects/createProject/patchProject/deleteProject`、`fetchSessions/createSession/patchSession/deleteSession`、`fetchTargetImpact`、`sendMessage(sessionId)`、`eventsUrl(sessionId)`；删除 channel/roster/attach/detach 系列 |
| `src/hooks/useWorkspace.ts` | ✏️（重写状态层） | `channels/roster/contact` → `projects/sessions/activeProjectId/activeSessionId`；`selectProject/selectSession/createSession/renameSession/deleteSession/saveProject/deleteProject`；Bot/Team CRUD 保留但不再 attach 频道 |
| `src/hooks/useHarnessChat.ts` | ✏️ | 签名 `(sessionId: string \| null)`；`threadId = sessionId`；`submit → sendMessage(sessionId)`；SSE URL 单一化 |
| `src/App.tsx` | ✏️（重点） | 左栏两层（项目列表 → 会话列表）、顶栏标题（对象 · 引擎/队长 · 项目）、详情条、footer 改「🛠 管理 + ⚙ 设置」、文案替换、空状态 |
| `src/components/ChannelModal.tsx` | 🔀 | → `ProjectModal.tsx`：去掉阵容勾选，仅名称/项目指令/cwd |
| `src/components/SessionCreateModal.tsx` | 🆕 | 对象选择器（Bot/小队二选一 Tab + 搜索框）+ 可选会话名 |
| `src/components/ManagePanel.tsx` | 🆕 | 左下「管理」入口弹窗，Tab「Bot 管理」「小队管理」，列表 + 新建/编辑（复用 BotModal/TeamModal）+ 删除（ConfirmDialog 展示影响会话数） |
| `src/components/DetailPanel.tsx` | ✏️ | 接收 project/session/target；展示项目指令、有效工作目录、对象资料；「编辑会话」入口 |
| `src/components/BotModal.tsx` / `TeamModal.tsx` | ✏️ | 文案替换；Bot 选项不再按频道过滤（全局可选） |
| `src/components/ConfirmDialog.tsx` | ✏️ | 支持多行影响说明（受影响会话 N 个） |
| `src/styles.css` | ✏️ | 左栏两层导航、管理面板、新建会话弹窗样式增量 |
| `src/chat-items.ts`、`ApprovalCard/Markdown/SettingsModal` | — | 不变 |
| `test/`（现有 5 个） | ✏️ | API 引用面同步（chat-items/engines/health-poll 测试基本无感） |

---

## 3. 数据结构与接口

### 3.1 新 API 路由表

| Method | Path | 说明 | 变更类型 |
|--------|------|------|----------|
| GET | `/health`、`/openapi.json`、`/engines/status`、`/engines/:engine/models` | 不变 | 保留 |
| GET/POST | `/projects` | 项目列表 / 新建 | 更名自 `/channels` |
| GET/PATCH/DELETE | `/projects/:projectId` | 项目详情 / 编辑 / 删除（≥1 约束 + 级联删会话） | 更名 |
| GET | `/projects/:projectId/sessions` | 该项目会话列表 `SessionSummary[]`（含 preview/unread，取代 roster） | 新增（取代 `/channels/:id/roster`） |
| POST | `/projects/:projectId/sessions` | 新建会话 `{ targetType, targetId, name? }` → 201 `SessionMeta` | 新增 |
| GET | `/sessions/:sessionId` | 会话详情（含内联 target） | 新增 |
| PATCH | `/sessions/:sessionId` | 重命名 / 置顶 / 归档 | 新增 |
| DELETE | `/sessions/:sessionId` | 删除会话 + transcript | 新增 |
| POST | `/sessions/:sessionId/messages` | 发消息（bot/team 统一入口）→ 202 `{ turnId, threadId, status }` | 更名合并自两条旧路由 |
| GET | `/sessions/:sessionId/events` | SSE（`?since=`、心跳、Last-Event-ID 补发不变） | 更名合并 |
| GET/DELETE | `/transcripts/:threadId` | threadId 即 sessionId，契约不变 | 保留 |
| POST | `/turns/:turnId/interrupt`、`/approvals/:approvalId` | 契约不变 | 保留 |
| GET/POST/PATCH/DELETE | `/bots`、`/teams` CRUD | 全局资源语义不变；DELETE 级联删会话 | 保留（行为增强） |
| GET | `/bots/:botId/impact`、`/teams/:teamId/impact` | `{ sessionCount }` 供删除确认框 | 新增 |
| GET/PATCH | `/settings`、`/account/*`、`/sync/*` | 不变（sync 实体 DTO 内部更名） | 保留 |
| — | `/channels*`、`/channels/:id/roster`、`/channels/:c/bots/:b/messages`、`/channels/:c/teams/:t/messages`、`/channels/:c/bots/:b/events`、`/channels/:c/teams/:t/events`、`POST/DELETE /channels/:id/bots/:botId` | 全部移除 | 删除 |

> transcript 路由沿用 `/transcripts/:sessionId`（现挂在 `routes/events.ts`），不另起 `/sessions/:id/transcript`，减少 UI 改动面。

### 3.2 请求/响应示例

```jsonc
// POST /projects  → 201
{ "id": "pj-x7k2", "name": "电商后台", "sharedPrompt": "...", "cwd": "/path" }

// POST /projects/pj-x7k2/sessions  → 201
{ "targetType": "bot", "targetId": "eng", "name": "改 bug 会话" }
// 服务端补全：id=sess-<ulid>（无":"）、name 缺省取对象名、createdAt

// GET /projects/pj-x7k2/sessions → 200
{ "projectId": "pj-x7k2",
  "sessions": [ { "session": {...}, "target": {"id":"eng","name":"工程助手","engine":"codex",...},
                  "preview": "已修复登录态…", "unread": 2, "approvalPending": false } ] }

// GET /bots/eng/impact → 200   // OQ-N9 二次确认
{ "targetType": "bot", "targetId": "eng", "sessionCount": 3 }
```

### 3.3 错误码变更

| code | HTTP | 场景 | 变更 |
|------|------|------|------|
| `LAST_PROJECT` | 400 | 删最后一个项目 | 更名自 `LAST_CHANNEL` |
| `REFERENCED` | 409 | 删 Bot 被小队引用（保留；会话引用不再阻断，走级联） | 语义收窄 |
| `NOT_FOUND` / `VALIDATION` / `THREAD_BUSY` / `ENGINE_UNAVAILABLE` / `TOO_MANY_TURNS` / `INTERNAL` | — | 不变；`NOT_FOUND` 文案改为「项目/会话 N 不存在」 | 保留 |

### 3.4 与旧 /channels API 的兼容说明

- **破坏性变更，无双跑、无 301 兼容层**。理由：UI 与 Harness 同仓同版本发布（Electron 内嵌同端口），不存在外部调用方；保留双路由会使 Registry 需同时维护两套键空间，违背本轮简化目标。
- `GET /channels/:id/roster` 的能力由 `GET /projects/:id/sessions` 完整承接（响应结构从 `bots[]+teams[]` 分区改为统一 `sessions[]`，UI 需同步改，属本计划 T05）。
- 旧数据由迁移器承接（§4.3 时序图），接口层不留旧字段。

---

## 4. 调用流程时序图

### 4.1 新建会话

```mermaid
sequenceDiagram
  participant UI as UI(SessionCreateModal)
  participant API as POST /projects/:pid/sessions
  participant SS as SessionService
  participant Reg as Registry
  participant Store as json-store

  UI->>API: { targetType:'bot', targetId:'eng', name? }
  API->>SS: create(projectId, body)
  SS->>Reg: requireProject / requireBot 或 requireTeam
  SS->>SS: 生成 sessionId(sess-*, 无冒号)、name 缺省取对象名
  SS->>Reg: createSession(meta)   // 唯一性 + ID 校验
  Reg->>Store: writeJsonAtomic(sessions.json)
  SS-->>API: SessionMeta
  API-->>UI: 201
  UI->>UI: 自动切入新会话（setActiveSessionId）
```

### 4.2 在会话中发消息（Bot / 小队统一）

```mermaid
sequenceDiagram
  participant UI
  participant API as POST /sessions/:sid/messages
  participant Chat as ChatService
  participant Reg as Registry
  participant TC as turn-context
  participant Orch as TeamOrchestrator
  participant TM as TurnManager
  participant Hub as EventHub(SSE)
  participant TS as TranscriptStore

  UI->>API: { text, images? }
  API->>Chat: sendMessage(sessionId, body)
  Chat->>Reg: requireSession(sessionId)
  Chat->>Reg: requireProject(session.projectId)

  alt targetType='bot'
    Chat->>TC: buildBotSessionTurnContext(project, session, bot, text)
    TC-->>Chat: { threadId=sessionId, system=bot.prompt+project.sharedPrompt, cwd=project.cwd??bot.cwd }
    Chat->>TS: append user 行
    Chat->>TM: startBotTurn(ctx, bot)
  else targetType='team'
    Chat->>Orch: runTeamTurn(session, text)
    Orch->>TC: buildTeamSessionTurnContext(...)  // 队长接单
    Orch->>TS: append user 行
    Orch->>TM: startBotTurn(队长 ctx)
    Note over Orch: 队长完成 → 解析 assignments → 串行成员 turn（同 threadId, memberBotId 区分）→ 汇总
  end

  loop 流式
    TM->>Hub: publish(runtime 事件, threadId=sessionId)
    Hub-->>UI: SSE /sessions/:sid/events
    TM->>TS: append runtime 行
  end
  TM->>Hub: turn.completed
  API-->>UI: 202 { turnId, threadId=sessionId, status }
```

### 4.3 迁移启动流程（v0.5 数据 → 项目 + 默认会话）

```mermaid
sequenceDiagram
  participant Main as Harness main.ts
  participant Mig as migrate-v06.ts
  participant FS as 磁盘(~/.botmaestro)
  participant Reg as Registry.load

  Main->>FS: ensureSeedData（幂等，只补缺省文件）
  Main->>FS: read meta.json
  alt schemaVersion >= 2
    Main->>Reg: Registry.load（读 projects.json + sessions.json）
  else 待迁移（schemaVersion 1 或缺失）
    Main->>FS: 备份 channels.json/threads//bots//teams//meta.json → backup-v0.5/
    Main->>Mig: migrateV06(dataDir)
    Mig->>FS: 读 channels.json
    loop 每个旧 channel C
      Mig->>FS: projects.json ← {name, sharedPrompt, cwd}
      loop C.botIds 每个 bot B
        Mig->>FS: sessions.json ← {sess-*, projectId, 'bot', B.id, name=B.name}
        Mig->>FS: threads/C_B.ndjson → threads/sess-*.ndjson（重命名继承）
      end
      loop C.teamIds 每个 team T
        Mig->>FS: sessions.json ← {sess-*, projectId, 'team', T.id, name=T.name}
        Mig->>FS: threads/team_C_T.ndjson → threads/sess-*.ndjson
      end
    end
    Mig->>FS: 写 meta.json {schemaVersion:2}；删除 channels.json
    Mig-->>Main: { projectCount, sessionCount }（中文摘要提示）
    Main->>Reg: Registry.load
  end
  Note over Main,FS: 任一 JSON 解析失败 → MigrationError：<br/>不写任何文件（备份先行），进程以只读恢复模式启动并提示
  Note over Main,FS: 二次启动 schemaVersion=2 → 直接跳过（幂等）
```

---

## 5. 任务列表（有序、含依赖与验收要点）

> 硬约束：≤5 个任务；首个任务为基础设施（协议/契约层）；每任务 ≥3 个文件；并行度：T02 与 T05 的 api 类型部分可在 T01 后并行，T05 整体收尾需 T03。

| 任务 | 名称 | 涉及文件 | 依赖 | 优先级 | 验收要点 |
|------|------|----------|------|--------|----------|
| **T01** | protocol 域模型与契约 | `protocol/src/api.ts`、`resources.ts`、`ids.ts`、`errors.ts`、`index.ts`、`openapi/*.test.ts`、`ids.test.ts` | — | P0 | Project/Session/SessionSummary/TargetImpact schema 定稿；`botThreadId/teamThreadId` 标 deprecated；`threadIdToFileStem` 通过 sessionId 直透与 member stem 用例；openapi 对齐测试通过 |
| **T02** | 持久化迁移 + Registry | `harness/src/persistence/migrate-v06.ts`🆕、`seed.ts`、`domain/registry.ts`、`services/sync/sanitize.ts`、`services/sync/sync-client.ts`、`main.ts` | T01 | P0 | 旧 channels.json 迁移后消息条数一致、备份目录存在、二次启动不重复迁移（幂等）；损坏 JSON → 只读恢复不写盘；Registry 级联删除（项目/Bot/小队）+ sessionsReferencingTarget 正确；sync DTO project/session 实体单测（禁上云字段锁死） |
| **T03** | 服务与路由 | `harness/src/services/project-service.ts`🔀、`session-service.ts`🆕、`bot-service.ts`、`team-service.ts`、`chat-service.ts`、`domain/turn-context.ts`、`runtime/team-orchestrator.ts`、`http/routes/projects.ts`🔀、`sessions.ts`🆕、`bots.ts`、`teams.ts`、`events.ts`、`server.ts`、`app-context.ts`、`openapi-document.ts`；删除 `routes/channels.ts`、`routes/messages.ts`；`drivers/core/src/spi.ts`、cursor/codebuddy probe 测试夹具 | T01, T02 | P0 | §3.1 路由表全部可用；同一 Bot 同项目两会话历史互不串线；小队会话队长接单/成员回报/汇总行为与 v0.5 一致；SSE 仅推送当前会话事件、断线补发不串；`/bots/:id/impact` 返回正确会话数 |
| **T04** | Harness 测试改造 | `harness/test/projects-crud.test.ts`🔀(原 channels-crud)、`migration-v06.test.ts`🆕、`message-flow.test.ts`、`team-flow.test.ts`、`thread-busy.test.ts`、`transcript-history.test.ts`、`m1-gate.test.ts`、`m2-gate.test.ts`、`sync-flow.test.ts`、`health.test.ts` | T03 | P0 | 全测试绿；migration 用例覆盖：正常迁移 / 幂等二次启动 / 损坏 JSON 恢复模式 / transcript 重命名条数一致；message-flow 走 `/sessions/:id/messages` 全链路（3 delta → SSE 3 条 → NDJSON 3 行） |
| **T05** | UI 全量改造（api 层 + 状态层 + 组件 + 文案） | `ui/src/api.ts`、`hooks/useWorkspace.ts`、`hooks/useHarnessChat.ts`、`App.tsx`、`components/ProjectModal.tsx`🔀、`SessionCreateModal.tsx`🆕、`ManagePanel.tsx`🆕、`DetailPanel.tsx`、`BotModal.tsx`、`TeamModal.tsx`、`ConfirmDialog.tsx`、`styles.css`、`ui/test/*` | T01, T03 | P0 | 全站无「频道」文案残留、侧栏无 Bot/小队管理入口；任意项目可对任意全局 Bot/小队新建会话并流式对话 + 审批 + 中断；切换会话/项目不中断其他会话进行中的 turn；删 Bot/小队/项目均有中文二次确认并列影响会话数；空项目空会话空状态文案对齐 PRD §5.1 |

---

## 6. 依赖包列表

**无新增第三方依赖。** 全部沿用现有：`hono`（路由/SSE）、`zod`（校验）、react 19、vitest。迁移仅需 `node:fs/promises`（`cp`/`rename`/`rm`），无新包。

---

## 7. 共享知识（跨文件约定）

1. **命名**：`Project`（保留原 Channel 字段名 `sharedPrompt`/`cwd`，不做字段改名以免二次迁移）；`SessionMeta`；服务类 `ProjectService` / `SessionService`；UI hook 状态 `projects` / `sessions` / `activeProjectId` / `activeSessionId`。
2. **session/targetType 枚举**：`targetType: 'bot' | 'team'`（`TargetTypeSchema`，protocol 单一来源）；`targetId` 全局引用 `bots`/`teams`。
3. **sessionId 规则**：`sess-` 前缀 + ULID 风格；**禁止含 `:`**（`assertValidSessionId` 在 Registry.createSession 与 UI `newEntityId("sess")` 双侧保证）；threadId ≡ sessionId；成员子 turn 预留键 `${sessionId}:member:${memberBotId}`。
4. **SSE 事件名**：仍为 `runtime`（信封 `{v:1,type,...}`）与 `ping`；事件类型表不变；所有事件 `threadId` 字段取 sessionId。
5. **错误码**：响应体统一 `{ error: { code, message } }`，message 中文；本轮唯一更名 `LAST_CHANNEL → LAST_PROJECT`。
6. **API 风格**：路径参数复数资源 `/projects`、`/sessions`；POST 创建返回 201；发消息 202；列表响应包一层 `{ projects: [...] }` / `{ sessions: [...] }`（对齐现有 `/channels`、`/bots` 风格）。
7. **迁移约定**：`meta.json.schemaVersion` 为唯一幂等标记；备份目录 `~/.botmaestro/backup-v0.5/`；迁移摘要 `{ projectCount, sessionCount }` 由 `/health` 附加字段 `lastMigration` 透出（UI 首屏中文提示一次）。
8. **同步 DTO**：实体 kind `project` / `session` / `bot` / `team`；旧 `channel` kind pull 时忽略；`sanitizeProject` 继续剥 `cwd`，`SessionMeta` 整体可上云。

---

## 8. 待明确事项

| # | 事项 | 现状假设 | 影响 |
|---|------|----------|------|
| Q1 | 迁移摘要提示的形态：`/health` 附加 `lastMigration` 字段 vs 迁移后本地通知 | 按共享知识 §7 采用 `/health` 透出，UI 顶部一次性 toast | T02/T05 |
| Q2 | mock 云端旧 `channel` 实体不做迁移（直接忽略） | 已假设；若主理人要求云端数据延续，需给 mock 后端补一个 kind 改名步骤 | T02 |
| Q3 | 会话列表未读数：v0.5 实际硬编码 0（无 thread-index），本轮是否落地真实未读计数 | 假设**暂不落地**（`SessionSummary.unread` 保留字段恒 0，行为与 v0.5 一致），真实未读列为后续迭代；PRD F-PJ-07 的「未读角标」需主理人确认是否必须 P0 | T03/T05 |
| Q4 | P1 会话能力（重命名/置顶/归档/会话级 cwd）API 与 schema 已预留，UI 本轮是否露出 | 假设仅 `重命名` 在右键菜单露出（成本低），置顶/归档/会话 cwd 延后 | T05 |
| Q5 | `?project=&session=` 深链（F-PJ-12）是否随本轮做 | 假设不做（PRD 标 P1） | T05 |

---

*实施顺序强制：T01 →（T02 ∥ T05 类型准备）→ T03 → T04 / T05 收尾。任何 API breaking 变更（本轮为整表更名）须同步 bump `@botmaestro/protocol` 版本号并在本文档记录。*
