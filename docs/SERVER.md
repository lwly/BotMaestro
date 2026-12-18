# BotMaestro 服务端规划（Harness）

| 字段 | 内容 |
|------|------|
| 版本 | 当前实现 |
| 日期 | 2026-12-01 |
| 状态 | 路由与持久化对齐 Harness。文中未改写的分期段落若仍写 Channel，以 §6 为准 |
| 关联 | [PRD.md](./PRD.md) · [TECH.md](./TECH.md) |

---

## 1. 服务端定位

### 1.1 是什么 / 不是什么

| 是 | 不是 |
|----|------|
| 本机 **Harness**：统一 API、编排、持久化、驱动 CLI | 公网 SaaS、多租户账号系统 |
| 单进程 Node 服务，默认 `127.0.0.1:8799` | 远程执行 Agent 的云端 Worker |
| 对话与审批的 **唯一真相源** | 前端 `localStorage` 二次持久化 |

产品里的「服务端」= **`packages/harness`** + 由 `packages/cli` 暴露的 `botmaestro serve`。Electron 仅负责 **spawn / 监控** 该进程。

### 1.2 对外契约

```
Browser / Electron Renderer
        │  REST JSON
        │  SSE (text/event-stream)
        ▼
   Harness HTTP（同端口可托管 UI 静态资源）
        │
        ├── Registry（项目 / 会话 / Bot / 小队）
        ├── ChatService（发消息 → Turn）
        ├── EventHub（按 thread 扇出 SSE）
        ├── TranscriptStore（NDJSON）
        ├── PermissionBroker
        ├── TurnManager + DriverHost
        └── TeamOrchestrator（小队）
```

协议类型统一定义在 **`packages/protocol`**，Harness 与 UI 共同引用，避免重复 DTO。

---

## 2. 进程与启动

### 2.1 入口

| 命令 | 行为 |
|------|------|
| `botmaestro serve` | 启动 Harness；可选 `--port` `--data-dir` `--host 127.0.0.1` |
| `botmaestro doctor` | 不常驻；探测端口、数据目录、四引擎 `probe()` |
| Electron main | `spawn(node, [harness/dist/main.js, ...args])` → `waitForHealth()` |

### 2.2 启动顺序

```mermaid
sequenceDiagram
  participant CLI
  participant Harness
  participant Store
  participant Drivers

  CLI->>Harness: fork / import main
  Harness->>Harness: loadConfig(env + ~/.botmaestro/settings.json)
  Harness->>Store: open dataDir, migrate if needed
  Store-->>Harness: Registry snapshot
  Harness->>Drivers: register(cursor, codex, codebuddy, deepseek, devin, claude, opencode, kiro, copilot, qoder, qodercn, grok, gemini)
  Harness->>Drivers: probe() 并行（缓存 60s）
  Harness->>Harness: bind HTTP 127.0.0.1:8799
  Harness->>Harness: mount static(ui/dist) 可选
  Harness-->>CLI: GET /health ok
```

### 2.3 优雅关闭

1. 停接新请求（`503` + `Connection: close`）。
2. `TurnManager.cancelAll()`：中断全部子进程 turn。
3. `EventHub.closeAll()`：结束 SSE 连接。
4. `Store.flush()`：写完 transcript 队列。
5. `process.exit(0)`；超时 10s 强制退出。

---

## 3. 包内模块划分

### 3.1 目录结构（`packages/harness`）

```
packages/harness/
├── src/
│   ├── main.ts                 # 入口：createApp + listen
│   ├── config.ts               # 端口、dataDir、日志级别、并发上限
│   ├── app-context.ts          # 依赖注入容器（单例）
│   │
│   ├── http/
│   │   ├── server.ts           # Hono app 装配
│   │   ├── middleware/
│   │   │   ├── request-id.ts
│   │   │   ├── error-handler.ts
│   │   │   ├── cors.ts
│   │   │   └── static-ui.ts
│   │   └── routes/
│   │       ├── health.ts
│   │       ├── channels.ts
│   │       ├── bots.ts
│   │       ├── teams.ts
│   │       ├── messages.ts     # bot + team 发消息
│   │       ├── events.ts       # SSE
│   │       ├── turns.ts
│   │       ├── approvals.ts
│   │       ├── transcripts.ts
│   │       └── settings.ts
│   │
│   ├── domain/
│   │   ├── registry.ts         # 内存索引 + 引用校验
│   │   ├── turn-context.ts     # buildTurnContext()
│   │   └── errors.ts           # AppError → HTTP
│   │
│   ├── services/
│   │   ├── chat-service.ts     # 用户消息入口
│   │   ├── channel-service.ts
│   │   ├── bot-service.ts
│   │   ├── team-service.ts
│   │   └── settings-service.ts
│   │
│   ├── runtime/
│   │   ├── turn-manager.ts     # 并发、排队、interrupt
│   │   ├── driver-host.ts      # 按 engine 选 Driver
│   │   ├── team-orchestrator.ts
│   │   ├── assignment-parser.ts
│   │   └── permission-broker.ts
│   │
│   ├── events/
│   │   ├── event-bus.ts        # 进程内 pub/sub
│   │   ├── event-hub.ts        # threadId → SSE 订阅者
│   │   └── sse-writer.ts       # 序列号、心跳、Last-Event-ID
│   │
│   └── persistence/
│       ├── data-dir.ts         # 路径解析、mkdir
│       ├── json-store.ts       # 原子写 meta（tmp + rename）
│       ├── transcript-store.ts # NDJSON append + 读分页
│       ├── thread-index.ts     # 未读 / 置顶 / preview
│       ├── approval-audit.ts
│       └── seed.ts             # 首次安装默认数据
│
├── test/
└── package.json
```

### 3.2 `AppContext`（依赖图）

```typescript
interface AppContext {
  config: HarnessConfig;
  registry: Registry;
  store: PersistenceFacade;   // json + transcript + audit
  eventBus: EventBus;
  eventHub: EventHub;
  broker: PermissionBroker;
  turnManager: TurnManager;
  driverHost: DriverHost;
  orchestrator: TeamOrchestrator;
  chat: ChatService;
  // services...
}
```

**规则**：Route 层只做校验与 DTO 映射，业务进 Service；**禁止** Route 直接 `spawn` CLI。

---

## 4. 分层职责

| 层 | 职责 | 禁止 |
|----|------|------|
| **http/routes** | Zod 解析 body、鉴权占位（v1 无）、调用 Service、映射状态码 | 业务分支、文件 IO |
| **services** | 用例编排：CRUD、发消息、清空会话 | 操作 HTTP Response |
| **runtime** | Turn 生命周期、Driver、审批等待、小队状态机 | 直接读 HTTP header |
| **persistence** | 读写磁盘、迁移、队列化 append | 理解 HTTP / SSE |
| **domain** | 纯函数：threadId、effectiveCwd、引用校验 | 副作用 |

---

## 5. 核心用例时序

### 5.1 Bot 发消息（单 turn）

```mermaid
sequenceDiagram
  participant UI
  participant API
  participant Chat
  participant TurnMgr
  participant Driver
  participant Hub
  participant Store

  UI->>API: POST .../bots/:id/messages
  API->>Chat: sendBotMessage(channel, bot, text)
  Chat->>Store: append user line + bump preview
  Chat->>TurnMgr: start(threadId, context)
  TurnMgr->>Hub: publish turn.started
  TurnMgr->>Driver: startTurn(ctx, onEvent)
  loop stream
    Driver->>TurnMgr: RuntimeEvent
    TurnMgr->>Hub: fan-out SSE
    TurnMgr->>Store: append event line
  end
  TurnMgr->>Hub: turn.completed
  API-->>UI: 202 { turnId }
```

**同 thread 并发**：若已有 `activeTurn`，返回 `409 THREAD_BUSY`（或 `202` + 同一 turnId，v1 建议 **拒绝** 并提示「生成中」）。

### 5.2 审批

```mermaid
sequenceDiagram
  participant Driver
  participant Broker
  participant Hub
  participant UI

  Driver->>Broker: requestApproval(payload)
  Broker->>Hub: approval.required
  Broker->>Broker: wait(decision, timeout 5m)
  UI->>Broker: POST /approvals/:id
  Broker->>Driver: resolve(decision)
  Broker->>Hub: approval.resolved
```

Broker 内部：`Map<approvalId, Deferred>` + 持久化 `approvals/<id>.json`（审计）。

### 5.3 小队消息（队长 + 成员）

```mermaid
sequenceDiagram
  participant UI
  participant Chat
  participant Orch
  participant TurnMgr
  participant Parser

  UI->>Chat: POST .../teams/:id/messages
  Chat->>Orch: runTeamTurn(channel, team, userText)
  Orch->>TurnMgr: captain turn
  TurnMgr-->>Orch: captain text complete
  Orch->>Parser: parseAssignments(text)
  alt 有分派
    loop 每个成员串行
      Orch->>TurnMgr: member turn
      TurnMgr-->>Orch: member result
    end
    opt summarize
      Orch->>TurnMgr: captain summary turn
    end
  end
  Orch->>Hub: team.orchestration.completed
```

---

## 6. HTTP 路由规划

### 6.1 路由表（v1 全量）

前缀约定：JSON `Content-Type: application/json`；错误体见 [TECH.md §9.2](./TECH.md#92-错误模型)。

| 分组 | Method | Path | Handler 归属 |
|------|--------|------|----------------|
| 契约 | GET | `/openapi.json` | `health.ts`（`@botmaestro/protocol` 同源） |
| 健康 | GET | `/health` | `health.ts` |
| 项目 | GET/POST | `/projects` | `routes/projects.ts` |
| | GET/PATCH/DELETE | `/projects/:projectId` | 删最后一个 → `LAST_PROJECT` |
| | GET/POST | `/projects/:projectId/sessions` | 会话列表 / 新建 |
| 会话 | GET/PATCH/DELETE | `/sessions/:sessionId` | `routes/sessions.ts` |
| 对话 | POST | `/sessions/:sessionId/messages` | Bot 与小队同一入口 |
| 流 | GET | `/sessions/:sessionId/events` | `event-hub` |
| Bot | GET/POST | `/bots` | `routes/bots.ts` |
| | GET/PATCH/DELETE | `/bots/:botId` | 删除校验小队引用；`GET .../impact` |
| 技能 | GET/POST | `/skills` | `routes/capabilities.ts` |
| | DELETE | `/skills/:skillId` | 只删登记，不删目录 |
| MCP | GET/POST | `/mcp-servers` | 同上；环境变量值留在本机 |
| | PATCH/DELETE | `/mcp-servers/:serverId` | |
| 小队 | GET/POST | `/teams` | `routes/teams.ts` |
| | GET/PATCH/DELETE | `/teams/:teamId` | `GET .../impact` |
| Turn | POST | `/turns/:turnId/interrupt` | `turn-manager` |
| 审批 | POST | `/approvals/:approvalId` | `permission-broker` |
| 历史 | GET | `/transcripts/:threadId` | query: `?cursor=&limit=` |
| | DELETE | `/transcripts/:threadId` | 清空会话 |
| 设置 | GET/PATCH | `/settings` | `settings-service` |
| 引擎 | GET | `/engines/status` | `driver-host.probeAll()` |

### 6.2 POST messages 请求/响应

**请求**

```json
{
  "text": "用户消息",
  "images": [{ "mime": "image/png", "base64": "..." }]
}
```

**响应 `202 Accepted`**

```json
{
  "turnId": "01HXYZ...",
  "threadId": "sess-seed-work-eng",
  "status": "started"
}
```

### 6.3 SSE `/events`

- Query：`?since=<sseId>`（可选，断线补发）。
- Header 响应：`Content-Type: text/event-stream`，`Cache-Control: no-cache`。
- 心跳：每 15s `event: ping`。
- 连接与 `threadId` 绑定；切换会话由客户端关闭旧连接。

### 6.4 Account / Sync（v1.x · M5）

对齐 [TECH.md §19](./TECH.md) 与 PRD §4.10。schemas 在 `@botmaestro/protocol` 的 `openapi.json` `components.schemas`。

| 分组 | Method | Path | 说明 | 状态 |
|------|--------|------|------|------|
| Account | POST | `/account/register` | 邮箱+密码（OQ-9）；可选验证码占位；返回 `Session` | ✅ mock（本机 `dataDir/account/`） |
| | POST | `/account/login` | 返回 `Session`（access / refresh） | ✅ |
| | POST | `/account/logout` | 清除本机会话令牌 | ✅ |
| | POST | `/account/refresh` | `RefreshRequest` → 新 `Session` | ✅ |
| | GET | `/account/session` | `SessionStatus`；未登录 **200** + `authenticated: false`（对齐 DTO） | ✅ |
| Sync | GET | `/sync/status` | `SyncStatus`：上次同步、暂停、错误 | ✅ mock Sync Client |
| | GET/PATCH | `/sync/policy` | `SyncPolicy`：transcript 范围、暂停 | ✅ |
| | POST | `/sync/run` | 触发一次推拉（后台，**不**阻塞发消息） | ✅ 202 |
| | POST | `/sync/cloud-data/delete` | 删除云端副本（可保留本机） | ✅ |

账号令牌：AES-GCM 加密落在 `account/session.enc`（**不**写入 `settings.json`）；`AccountService.getAccessToken()` 供 Sync Client 注入。未登录时项目与会话路径仍可用。

实现落点：Harness 内 **AccountService** + **SyncClient**（`services/sync/`）；默认 `sync.mode=mock`，云端目录 `BOTMAESTRO_SYNC_MOCK_DIR`（默认 `~/.botmaestro-sync-mock`，可跨 dataDir 共享）。mock 模式下账号 `users.json` 亦落在该共享根下的 `account/`，使设备 B 可用同邮箱登录得到同一 `userId`。冲突 **LWW**（实体 `updatedAt` / `revision`）。**禁止**经 Sync 上传引擎密钥、CLI 路径、`cwd`、审批审计（`sanitize` + 单测锁死）。

`BOTMAESTRO_SYNC_MODE=remote` 时使用 `BOTMAESTRO_SYNC_BASE_URL` 指向的 HTTP 服务，不再落 mock 目录。remote 服务契约：

| Method | Path | 说明 |
|--------|------|------|
| POST | `/account/register`、`/account/login`、`/account/refresh` | 请求/响应同 Harness account schemas，响应为 `Session` |
| POST | `/account/logout` | body `{ refreshToken }`；客户端忽略失败，保证本机可退出 |
| GET | `/sync/workspace` | `Authorization: Bearer <accessToken>`；无数据返回 404，否则返回 `CloudWorkspace` |
| PUT | `/sync/workspace` | 同鉴权；body `{ entities: SyncEntity[] }`，服务端按 token 归属用户并返回 `CloudWorkspace` |
| DELETE | `/sync/workspace` | 同鉴权；删除该用户云端 workspace |

非 loopback 的 remote `http://` 会被 Harness 拒绝；生产必须 `https://`。

**传输 / 存储加密（G11 · F-SYNC-06/07）**：

| 项 | 要求 |
|----|------|
| 生产 remote | **TLS 1.2+**（`BOTMAESTRO_SYNC_BASE_URL` 使用 `https://`）；禁止明文公网 |
| 本机 mock | 共享目录 / loopback **仅开发**；不提供 TLS 终结（标明非生产） |
| 服务端静态加密 | 真实后端职责；mock 文件 `0600` 仅为本机权限收紧 |
| transcript 客户端加密 | `PATCH /sync/policy` → `clientEncryptTranscript`；默认关；密文包见 `transcript-crypto` |

**可控性（F-SYNC-08/09）**：设置页展示上次同步时间、失败时「失败重试」（`POST /sync/run`）、暂停同步、删除云端数据（`keepLocal` 默认 true）。门禁：`pnpm m5:gate`。

**Hub 实现要点**：

```typescript
class EventHub {
  subscribe(threadId: string, writer: SseWriter): () => void;
  publish(threadId: string, event: RuntimeEvent & { sseId: string }): void;
  replay(threadId: string, since: string): AsyncIterable<...>;
}
```

`EventBus` 负责 runtime 内部广播（如 `probe` 完成）；`EventHub` 只面向 **已订阅的 thread** 扇出，避免全量广播。

---

## 7. TurnManager 设计

### 7.1 状态

```typescript
type TurnPhase = "starting" | "streaming" | "awaiting_approval" | "completed" | "failed" | "cancelled";

interface TurnRecord {
  turnId: string;
  threadId: string;
  botId: string;
  channelId: string;
  teamId?: string;
  role?: "captain" | "member";
  phase: TurnPhase;
  driverHandle?: TurnHandle;
  startedAt: number;
}
```

### 7.2 并发策略

| 配置项 | 默认 | 说明 |
|--------|------|------|
| `maxGlobalActiveTurns` | 8 | 防资源打满 |
| `maxTurnsPerThread` | 1 | 同会话互斥 |
| `memberTurnsSerial` | true | 小队成员 v1 串行 |

全局槽位满时：`429 TOO_MANY_TURNS`，中文提示稍后再试。

### 7.3 与 DriverHost

```typescript
class DriverHost {
  constructor(private drivers: Map<EngineId, EngineDriver>);
  probeAll(): Promise<ProbeResult[]>;
  getDriver(bot: BotMeta): EngineDriver;
}
```

`TurnManager` 只通过 `DriverHost.getDriver(bot)` 拿实现，不 import 具体 `drivers/codex`。

---

## 8. 持久化

### 8.1 `PersistenceFacade`

对上层暴露：

- `registry.load/save`（projects、sessions、bots、teams）
- `transcript.append(threadId, record)`
- `transcript.readPage(threadId, cursor, limit)`
- `threadIndex.patch(threadId, { unread, pinned, preview })`
- `audit.logApproval(...)`

### 8.2 NDJSON 行类型

每行一个 JSON（便于 `tail -f` 调试）：

```json
{ "kind": "message", "role": "user", "text": "...", "ts": "..." }
{ "kind": "runtime", "sseId": "1001", "event": { "type": "message.delta", ... } }
```

`kind: runtime` 与 SSE 载荷一致，重连时可从 transcript 重放。

### 8.3 原子写

- 小文件 meta：`writeFile(tmp)` → `rename`。
- NDJSON：单线程 **per-file 队列**；crash 时最多丢队列内未 flush 缓冲（v1 可接受，M2 可 `fsync` 每条）。

### 8.4 迁移

`~/.botmaestro/meta.json`：`{ "schemaVersion": 1 }`。

| 版本 | 变更 |
|------|------|
| 0 → 1 | 首次 seed：项目「工作 / 个人」、Bot、小队、默认会话 |
| v0.5 → 当前 | 若存在 `channels.json`，迁到 `projects.json` + `sessions.json`，transcript 改为 `<sessionId>.ndjson` |
| 未来 | SQLite 索引可选，NDJSON 保留为 event log |

---

## 9. 配置

### 9.1 来源优先级

`CLI flags` > 环境变量 `BOTMAESTRO_*` > `~/.botmaestro/settings.json` > 默认值

### 9.2 关键项

| 键 | 默认 | 说明 |
|----|------|------|
| `host` | `127.0.0.1` | **禁止**默认可公网 |
| `port` | `8799` | |
| `dataDir` | `~/.botmaestro` | |
| `maxGlobalActiveTurns` | `8` | |
| `approvalTimeoutMs` | `300000` | |
| `enginePaths.cursor/codex/codebuddy/deepseek/devin/claude/opencode/kiro/copilot/qoder/qodercn/grok/gemini` | null | 覆盖 PATH |
| `logLevel` | `info` | |
| `serveUi` | `true` | `serve` 时托管 `ui/dist` |

---

## 10. 中间件与错误

### 10.1 栈顺序

```
requestId → logger → cors → errorHandler → routes → notFound
```

### 10.2 `AppError` 映射

| code | HTTP | 场景 |
|------|------|------|
| `NOT_FOUND` | 404 | 资源不存在 |
| `VALIDATION` | 400 | Zod 失败 |
| `THREAD_BUSY` | 409 | 同 thread turn 进行中 |
| `ENGINE_UNAVAILABLE` | 503 | probe 失败 |
| `REFERENCED` | 409 | 删 Bot 被小队引用 |
| `LAST_PROJECT` | 400 | 删最后一个项目 |
| `TOO_MANY_TURNS` | 429 | 全局并发满 |

---

## 11. 安全（服务端）

- 监听地址校验：非 loopback 启动时打印 **醒目警告**（v1 可 `require --allow-insecure-bind`）。
- `cwd` / 审批路径：`path.resolve` + 可选 `workspaceRoots[]` 限制。
- 请求体大小：`text` 1MB、`images` 合计 10MB（可配）。
- 本机令牌：`localGuard` 要求 Host 为 loopback，并校验 `BOTMAESTRO_API_TOKEN`（或数据目录里生成的令牌）。页面经 meta `botmaestro-token` 注入，Electron 经 IPC 读取。远程指挥不走这条 HTTP，而走 relay 上的密封帧。

---

## 12. 可测试性

| 被测对象 | 手段 |
|----------|------|
| routes | Hono `app.request()` 集成测试 |
| TurnManager | mock `EngineDriver` 推事件 |
| Orchestrator | fixture 队长输出 + 假 Driver |
| TranscriptStore | 临时 `dataDir` |
| EventHub | 订阅收集 SSE 字符串 |

**M1 首个测试**：`POST message` → mock driver 发 3 个 delta → SSE 客户端收到 3 条 → NDJSON 3 行。

---

## 13. 实施分期（仅服务端）

与 [TECH.md §15](./TECH.md#15-实施计划对齐-prd-§9) 对齐，按可合并 PR 拆：

### Sprint S1（M1 核心，~5 天）

| # | 交付 |
|---|------|
| S1.1 | `protocol`：DTO + RuntimeEvent + AppError codes |
| S1.2 | `harness` 骨架：`main` `/health` config dataDir |
| S1.3 | `json-store` + seed + `GET/PATCH settings` |
| S1.4 | `transcript-store` + `GET transcripts` |
| S1.5 | `event-hub` + SSE ping |
| S1.6 | `turn-manager` + mock driver |
| S1.7 | `POST .../bots/.../messages` 端到端 |
| S1.8 | `cli serve` + Vitest 冒烟 |

### Sprint S2（M1 闭环，~5 天）

| # | 交付 |
|---|------|
| S2.1 | 真实 **Codex** driver 接入 `driver-host` |
| S2.2 | `permission-broker` + `POST approvals` |
| S2.3 | `interrupt` + 审计日志 |
| S2.4 | `GET /engines/status` |
| S2.5 | 静态 UI 托管 `static-ui.ts` |

### Sprint S3（M2 资源与会话，~7 天）

| # | 交付 |
|---|------|
| S3.1 | channels / bots / teams 全 CRUD + 引用校验 |
| S3.2 | `roster` + thread-index（未读/置顶） |
| S3.3 | `buildTurnContext` 频道 cwd / prompt |
| S3.4 | 多 thread 并行 turn 压测与 `429` |
| S3.5 | Cursor + CodeBuddy driver |

### Sprint S4（M2 小队，~5 天）

| # | 交付 |
|---|------|
| S4.1 | `team-orchestrator` 状态机 |
| S4.2 | `assignment-parser` |
| S4.3 | `POST teams/.../messages` + 成员事件 `memberBotId` |
| S4.4 | 清空/导出 transcript API |

---

## 14. 与 TECH 文档分工

| 文档 | 内容 |
|------|------|
| **TECH.md** | 全栈选型、前后端协同、Electron、风险；**§19 账号/同步（v1.x）** |
| **SERVER.md（本文）** | Harness 模块、路由、时序、存储、分期任务；**§6.4 Sync 草案** |
| **PRD.md** | 产品需求与验收（§4.10） |

服务端 API 或存储 breaking change 时：**先改 `protocol`**，再改 Harness，最后改 UI。

---

## 15. 开放项（实施前确认）

| 项 | 建议 |
|----|------|
| HTTP 框架 | Hono + `@hono/node-server` |
| Turn ID | ULID |
| SSE ID | 单调递增整数 per thread（持久化在 NDJSON） |
| 消息排队 | v1 不排队，409；P1 可选 per-thread FIFO |
| SQLite | M2 末或 M3 仅为 thread-index 加速，非阻塞 |

---

*下一步：落地 `packages/protocol` + `packages/harness/src/main.ts` 骨架，完成 S1.1–S1.2 即可在本地 `curl /health`。*