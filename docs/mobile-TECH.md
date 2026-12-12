# BotMaestro 手机指挥端 · 技术方案（mobile-TECH）

| 字段 | 内容 |
|------|------|
| 版本 | 当前实现 |
| 日期 | 2026-12-01 |
| 状态 | 与 `apps/mobile-uniapp`、`packages/relay-server` 对齐。下文若仍出现 Expo 或 `apps/mobile`，那是已废弃的选型，不要再按它建工程 |
| 上游文档 | [mobile-PRD.md](./mobile-PRD.md)、[TECH.md](./TECH.md)、[SERVER.md](./SERVER.md) |

当前实现：

1. 手机端是 **uni-app**（Vue 3 + Pinia），目录 `apps/mobile-uniapp`。H5 端口 5174。状态在 Pinia，不使用 Expo / zustand。
2. 云端中转是 `packages/relay-server`（Node + WSS，默认 `:8790`）。电脑端 Relay Client 在 harness 内；默认不连接，生成配对码时按需启用。
3. relay **不落 transcript**。有 contentKey 之后，RPC 与运行时事件走密封帧；电脑端拒绝明文指令。密钥在配对二维码或设置页展示，不交给 relay 保存。解绑后更换密钥。
4. 配对码一次性、约 5 分钟。扫码 JSON 含 `relayUrl`、`code`、`contentKey`。只输 6 位码必须再粘贴密钥。
5. 不做系统推送。连接条 + 应用内通知开关。
6. 信封与 RuntimeEvent 在 `@botmaestro/protocol`。手机审批裁决只有 `allow_once` 和 `deny`。

---

## Part A · 系统设计

### 1. 实现方案与框架选型

#### 1.1 难点分析

| 难点 | 对策 |
|------|------|
| 异地远程指挥（电脑无公网暴露） | 电脑端 Relay Client **主动连出** WSS 云端；延续「默认 loopback」安全模型，8799 仍不对外 |
| 流式回复跨公网 | 手机 ↔ 云端一条 WSS 长连接，RuntimeEvent 原样透传；`message.delta` 不做服务端解析 |
| 断线补发不丢（F-MB-09） | **补发职责放电脑端 Harness**（它已有 transcript + `sseId` 单调序号）：手机重连时带 `since`，Relay Client 从 transcript 重放。云端无状态，天然满足「不持久化明文」 |
| 审批安全（M-G5） | `approval.required` / 决策只是**事件与 RPC 透传**；超时 deny、Broker 唤醒、CLI spawn 全在电脑端本机执行 |
| 手机与 monorepo 类型共享 | `apps/mobile-uniapp` 依赖 `@botmaestro/protocol` |
| 配对安全 | 一次性 6 位码 + 设备令牌双向隔离：desktop 用 `deviceToken`，手机用 `mobileToken`，互不可冒充 |

#### 1.2 选型清单

| 层级 | 选型 | 理由 |
|------|------|------|
| 手机框架 | **uni-app**（Vue 3 + TS） | 一套代码出 H5 / App。页面在 `src/pages`：pair、sessions、devices、me、session、settings |
| 手机状态 | **Pinia** | 项目、会话、消息、连接、未读 |
| 扫码 | `uni.scanCode` | 真机增强；H5 以手输码 + 密钥为主 |
| 令牌 | 本地存储 binding（mobileToken、relayUrl、contentKey） | contentKey 只留在手机与电脑，不上传 relay |
| WSS 服务端 | **`ws` + Node http**（`packages/relay-server`） | 最小依赖、无框架心智；同一端口挂 HTTP（配对 claim/health）+ WS（透传） |
| Relay Client | `ws`（harness 内新增 `services/relay/`） | 复用 Node ≥20；自动重连指数退避 |
| 校验 | Zod（relay 信封 schema 进 `protocol`） | 与现有 RuntimeEvent 校验方式一致 |
| 依赖方向 | `protocol` ← `relay-server` / `harness` / `apps/mobile-uniapp` | 云端只 import 信封 schema，不 import harness |

> 不用 Socket.IO / NestJS / Colyseus：透传场景用裸 ws 最简单，信封自定义为 protocol 中的 Zod schema，三个端共享。

#### 1.3 总体架构

```
┌──────────────────────────┐   WSS (mobileToken)    ┌────────────────────────┐
│ 手机 App mobile-uniapp   │◄──────────────────────►│ 云端 relay-server       │
│ Vue 3 + Pinia            │  密封帧（有 contentKey）  │ :8790  ws + http        │
│ 只渲染 + 发 RPC           │                        │ 纯内存 / 配对 / 转发     │
└──────────────────────────┘                        └───────────▲────────────┘
                                                                │ WSS 出站连接
                                                                │ (deviceToken)
                                                    ┌───────────┴────────────┐
                                                    │ 电脑端 Harness (8799)    │
                                                    │ + Relay Client（新增）    │
                                                    │ TurnManager/Broker/Store │
                                                    │ spawn 引擎 CLI（本机）    │
                                                    └────────────────────────┘
```

关键原则（对齐 PRD §2）：

1. **Harness 是唯一真相源**。手机不直接调 8799（它在 loopback），一切经 Relay RPC 间接执行。
2. 云端 relay-server **无消息缓存**：只维护 `deviceId → desktop 连接`、`mobileToken → deviceId` 绑定、一次性配对码、在线状态。
3. 事件格式复用 RuntimeEvent；Relay 信封只加「路由 + 关联 id」外壳（§3.2）。

### 2. 文件列表（相对仓库根 `bot/`）

#### 2.1 协议层（修改 `packages/protocol`）

| 文件 | 新增/修改 | 内容 |
|------|-----------|------|
| `packages/protocol/src/relay.ts` | 新增 | Relay 信封、配对、设备、RPC 全部 Zod schema 与类型（§3） |
| `packages/protocol/src/index.ts` | 修改 | `export * from "./relay.js"` |

#### 2.2 云端中转 `packages/relay-server`（新增 package）

| 文件 | 内容 |
|------|------|
| `packages/relay-server/package.json` | `@botmaestro/relay-server`，bin 可选 |
| `packages/relay-server/tsconfig.json` | 对齐 harness tsconfig |
| `packages/relay-server/src/config.ts` | 端口（`RELAY_PORT` 默认 8790）、绑定文件路径 |
| `packages/relay-server/src/store.ts` | 内存注册表：devices / mobiles / bindings / pairingCodes / 连接句柄；绑定元数据可选落 JSON（非 transcript） |
| `packages/relay-server/src/pairing.ts` | 6 位码生成、一次性消费、5 分钟过期 |
| `packages/relay-server/src/http.ts` | `GET /health`、`POST /pairing/claim`（手机换 token，唯一免鉴权端点） |
| `packages/relay-server/src/ws.ts` | ws server：desktop/mobile 两类连接鉴权 + 路由转发 |
| `packages/relay-server/src/main.ts` | 启动入口（http + ws 同端口） |

#### 2.3 电脑端 Harness（修改 `packages/harness` + `packages/ui`）

| 文件 | 新增/修改 | 内容 |
|------|-----------|------|
| `packages/harness/src/services/relay/relay-client.ts` | 新增 | 出站 WSS、断线指数退避重连（1s→2s→…→30s 封顶）、心跳 |
| `packages/harness/src/services/relay/rpc-handlers.ts` | 新增 | RPC → 本地服务映射（bootstrap/history/send_message/interrupt/resolve_approval/events.subscribe） |
| `packages/harness/src/services/relay/event-forwarder.ts` | 新增 | 挂 `ctx.hub`，RuntimeEvent（含 sseId）打包成信封推云端 |
| `packages/harness/src/persistence/relay-credentials.ts` | 新增 | `~/.botmaestro/relay/credentials.json`（deviceId + deviceToken，0600）与待消费配对码持久化 |
| `packages/harness/src/config.ts` | 修改 | `relayEnabled / relayUrl`（env：`BOTMAESTRO_RELAY_ENABLED`、`BOTMAESTRO_RELAY_URL`） |
| `packages/harness/src/app-context.ts` | 修改 | 实例化 RelayClient，注册到 context；shutdown 时关闭 |
| `packages/harness/src/main.ts` | 修改 | 启动/关闭 relay client |
| `packages/harness/src/http/routes/settings.ts` | 修改 | 暴露 relay 状态 + `POST /relay/pairing-code`（生成配对码，含 QR payload） |
| `packages/ui/src/components/SettingsModal.tsx` | 修改 | 「远程指挥」区块：开关、云端地址、显示 QR + 6 位码（复用现有 modal 风格） |
| `packages/ui/src/components/QrCode.tsx` | 新增 | 零依赖 SVG QR 生成器（或 `qrcode` 生成 dataURL，二选一） |

#### 2.4 手机 App（已落地为 `apps/mobile-uniapp`，下表 Expo 路径作废）

| 文件 | 内容 |
|------|------|
| `apps/mobile/package.json` | Expo SDK 52、expo-router、依赖见 §6 |
| `apps/mobile/app.json` | Expo 配置（name/scheme） |
| `apps/mobile/babel.config.js` | expo-router babel preset |
| `apps/mobile/metro.config.js` | monorepo watchFolders（指向仓库根，解析 `@botmaestro/protocol`） |
| `apps/mobile/tsconfig.json` | extends expo；paths 指向 src |
| `apps/mobile/app/_layout.tsx` | 根布局：加载令牌 → 无绑定跳配对页 |
| `apps/mobile/app/index.tsx` | 重定向（有绑定→/(tabs)/sessions，无→/pair） |
| `apps/mobile/app/pair.tsx` | 配对页（F-MB-01）：扫码 + 手动输码 |
| `apps/mobile/app/(tabs)/_layout.tsx` | 三 Tab：会话 / 设备 / 我的 |
| `apps/mobile/app/(tabs)/sessions.tsx` | 会话列表（F-MB-03）：设备在线状态头、会话项、未读、审批红标 |
| `apps/mobile/app/(tabs)/devices.tsx` | 设备页（F-MB-02）：列表、在线状态、解绑 |
| `apps/mobile/app/(tabs)/me.tsx` | 我的（设置入口、连接状态、退出登录） |
| `apps/mobile/app/session/[sessionId].tsx` | 会话详情（F-MB-04/05/06/07/08）：消息流 + 审批卡片 + 停止 + 输入区 |
| `apps/mobile/app/settings.tsx` | 设置页（F-MB-10） |
| `apps/mobile/src/lib/relay-client.ts` | 手机端 WSS 客户端：鉴权连接、RPC 请求/响应关联、`since` 记录、指数退避重连 |
| `apps/mobile/src/lib/store.ts` | zustand：devices、sessions、per-session 消息/流式缓冲、连接状态、未读 |
| `apps/mobile/src/lib/settings.ts` | SecureStore 读写 mobileToken；主题/通知偏好（AsyncStorage） |
| `apps/mobile/src/components/ApprovalCard.tsx` | 审批卡片（F-MB-06）：命令原文横滚 + 允许/拒绝 + 状态折叠 |
| `apps/mobile/src/components/MessageBubble.tsx` | 用户/Bot 气泡 + Markdown |
| `apps/mobile/src/components/ToolChip.tsx` | `tool.invoked` 活动条 |
| `apps/mobile/src/components/ConnectionBanner.tsx` | 顶部连接状态横幅（F-MB-09） |
| `apps/mobile/src/theme.ts` | 深浅色 token（跟随系统） |

#### 2.5 根目录（修改）

| 文件 | 内容 |
|------|------|
| `pnpm-workspace.yaml` | 增加 `"apps/*"` |
| `package.json` | 增加 `dev:relay`、`dev:mobile` 脚本 |

### 3. 数据结构与接口

#### 3.1 核心数据模型（类图）

```mermaid
classDiagram
    %% ===== protocol（三端共享） =====
    class RelayEnvelope {
        <<discriminated union·kind>>
        +v: 1
    }
    class DesktopHelloFrame {
        +deviceId: string
        +deviceToken: string
    }
    class MobileHelloFrame {
        +token: string
    }
    class RpcFrame {
        +id: string
        +method: RpcMethod
        +params: unknown
    }
    class RpcResultFrame {
        +id: string
        +ok: boolean
        +result? ErrorShape
    }
    class RuntimeForwardFrame {
        +sessionId: string
        +sseId: string
        +event: RuntimeEvent
    }
    class PresenceFrame {
        +deviceId: string
        +online: boolean
        +deviceName: string
    }
    class QrPayload {
        +relayUrl: string
        +deviceId: string
        +code: string
    }

    %% ===== relay-server（云端，无 transcript 持久化） =====
    class RelayStore {
        -devices: Map~deviceId, DeviceRecord~
        -mobiles: Map~mobileId, MobileRecord~
        -bindings: Map~mobileId, Set~deviceId~~
        -pairingCodes: Map~code, PairingRecord~
        -desktopSockets: Map~deviceId, WebSocket~
        -mobileSockets: Map~mobileId, WebSocket~
        +registerDevice() DeviceCredentials
        +createPairingCode(deviceId) PairingRecord
        +claimCode(code, deviceName) MobileCredentials
        +routeToDesktop(deviceId, frame) void
        +routeToMobile(mobileId, frame) void
        +setOnline(deviceId, online) void
    }
    class PairingRecord {
        +code: string(6位)
        +deviceId: string
        +expiresAt: Date(5min)
        +used: boolean
    }
    class DeviceRecord {
        +deviceId: string
        +deviceName: string
        +online: boolean
        +lastSeenAt: Date
    }

    %% ===== harness Relay Client（电脑端） =====
    class RelayClient {
        -ws: WebSocket?
        -backoffMs: number(1s→30s)
        +start() void
        +stop() void
        -onRpc(frame) void
        -forwardEvent(ev, sseId) void
    }
    class RpcHandlers {
        -ctx: AppContext
        +bootstrap() BootstrapResult
        +history(sessionId, before?, limit) HistoryResult
        +sendMessage(sessionId, text) SendResult
        +interrupt(turnId) void
        +resolveApproval(approvalId, decision) void
        +eventsSubscribe(sinceMap) void
    }
    class RelayCredentials {
        +deviceId: string
        +deviceToken: string
        +relayUrl: string
    }

    %% ===== 手机端 =====
    class MobileRelayClient {
        -ws: WebSocket?
        -pendingRpc: Map~id, resolver~
        -sinceMap: Map~sessionId, sseId~
        +connect(token) void
        +rpc(method, params) Promise
        -resubscribeAll(sinceMap) void
    }
    class MobileStore {
        +connection: "online"|"reconnecting"|"offline"
        +device: DeviceInfo?
        +sessions: SessionSummary[]
        +messages: Map~sessionId, ChatItem[]~
        +streaming: Map~turnId, string~
        +unread: Map~sessionId, number~
        +applyRuntime(sessionId, sseId, ev) void
    }

    RelayEnvelope <|-- DesktopHelloFrame
    RelayEnvelope <|-- MobileHelloFrame
    RelayEnvelope <|-- RpcFrame
    RelayEnvelope <|-- RpcResultFrame
    RelayEnvelope <|-- RuntimeForwardFrame
    RelayEnvelope <|-- PresenceFrame
    RelayClient --> RpcHandlers : 分发 RPC
    RelayClient --> RelayCredentials : 读取本机凭据
    RelayStore o-- PairingRecord
    RelayStore o-- DeviceRecord
    MobileRelayClient --> MobileStore : runtime 事件写入
    RpcHandlers --> AppContext : 调既有 services
```

#### 3.2 信封格式（`protocol/src/relay.ts`）

所有帧共用外层 `{ v: 1, kind: ..., ... }`，Zod discriminated union：

| kind | 方向 | 字段 | 说明 |
|------|------|------|------|
| `desktop.hello` | 电脑→云 | `deviceId, deviceToken` | 首帧鉴权；未注册则自动 provisioning |
| `desktop.ready` | 云→电脑 | `ok` | 鉴权结果 |
| `mobile.hello` | 手机→云 | `token` | 首帧鉴权 |
| `mobile.ready` | 云→手机 | `deviceId, deviceName, online` | 当前绑定设备与在线状态 |
| `rpc` | 手机→云→电脑 | `id, method, params` | 手机指令 |
| `rpc.result` | 电脑→云→手机 | `id, ok, result?/error{code,message}` | RPC 回包 |
| `runtime` | 电脑→云→手机 | `deviceId, sessionId, sseId, event: RuntimeEvent` | **event 为原样 RuntimeEvent，云端不解析不改写** |
| `presence` | 云→手机 | `deviceId, deviceName, online` | 电脑端上/下线广播 |
| `pairing.created` | 电脑→云 | `code, expiresAt, qrPayload` | 电脑端发起配对 |
| `pairing.claimed` | 云→电脑 | `mobileId, deviceName` | 通知电脑端新手机绑定成功 |

`sseId` 沿用 harness 现有 EventHub 的 per-session 单调序号（同 SSE `id:`），是补发游标。

#### 3.3 RPC 方法清单（手机 → 电脑端）

| method | params | result | 映射的现有能力 |
|--------|--------|--------|----------------|
| `bootstrap` | — | `{ device: {name, version}, projects: Project[], sessions: SessionSummary[] }` | `projects.list()` + `sessions.listByProject()` |
| `history` | `{ sessionId, before?: sseId, limit=50 }` | `{ lines: [{sseId, event}] }` | `transcripts.readRuntimeSince`（复用 SSE 重放查询，倒序分页） |
| `send_message` | `{ sessionId, text }` | `{ turnId }`；忙时 error `BUSY` | `chat.sendMessage`（409 → `BUSY`） |
| `interrupt` | `{ turnId }` | `{ ok }` | `turns` 路由的 interrupt |
| `resolve_approval` | `{ approvalId, decision: allow_once\|deny }` | `{ ok }` | `broker.respond`（`allow_dir` 原型期不下放手机） |
| `events.subscribe` | `{ since?: Record<sessionId, sseId> }` | `{ ok }`；后续事件以 `runtime` 帧推送 | 重连补发：比对 `since`，从 transcript 重放缺失段再进实时流 |

#### 3.4 REST（relay-server，仅 2 个）

| Method | Path | 说明 |
|--------|------|------|
| GET | `/health` | `{ ok, devices, online }` |
| POST | `/pairing/claim` | body `{ code, deviceName }` → `200 { mobileToken, deviceId, deviceName }`；`410` 码过期/已用，`404` 码不存在 |

> 电脑端生成配对码走 `POST /relay/pairing-code`（本机 8799，桌面设置页调用），经 WSS `pairing.created` 同步给云端，手机 claim 时云端校验内存中的码 —— 码本身不经手机可达的 REST 创建。

#### 3.5 令牌与安全模型

| 令牌 | 签发 | 存放 | 用途 |
|------|------|------|------|
| `deviceToken` | 云端 provisioning（首次 `desktop.hello` 自动注册） | `~/.botmaestro/relay/credentials.json`（0600） | 电脑端连云鉴权 |
| 配对码 | 电脑端生成，6 位数字，一次性，5 分钟过期 | 云端内存 | 手机 claim 凭证 |
| `mobileToken` | claim 成功时云端签发，每手机每设备唯一 | 手机 SecureStore | 手机连云鉴权 |

- 云端路由硬约束：`rpc` 帧只能发往**该手机已绑定的**设备；设备离线 → `rpc.error {code:"DEVICE_OFFLINE"}`。
- 决策/执行分离：手机只能发 `resolve_approval` RPC，真正的超时 deny、Broker 唤醒、CLI spawn 全在电脑端（现有 PermissionBroker 逻辑不动）。
- WSS URL 携带 token（`?token=`）为原型简化，正式期改 `Sec-WebSocket-Protocol` 或首帧鉴权（本设计已用首帧鉴权，URL 可不带敏感信息）。

### 4. 程序调用流程

#### 4.1 配对流程（F-MB-01）

```mermaid
sequenceDiagram
    participant UI as 桌面设置页
    participant H as Harness+RelayClient
    participant R as relay-server
    participant M as 手机 App

    UI->>H: POST /relay/pairing-code
    H->>H: 生成 6 位码 + qrPayload(deviceId,code,relayUrl)
    H->>R: WSS pairing.created {code, expiresAt, qrPayload}
    H-->>UI: 返回 QR + 码（5 分钟倒计时展示）
    M->>M: 扫码解析 qrPayload（或手输码）
    M->>R: POST /pairing/claim {code, deviceName}
    alt 码有效且未过期
        R->>R: 消费码，签发 mobileToken，建立绑定 mobileId↔deviceId
        R-->>M: 200 {mobileToken, deviceId, deviceName}
        M->>M: SecureStore 存 token，转会话列表
        R->>H: pairing.claimed {mobileId}
        H-->>UI: 「手机 xxx 已连接」
        M->>R: WSS mobile.hello {token}
        R-->>M: mobile.ready {deviceId, online:true}
    else 码过期/已用/不存在
        R-->>M: 410/404 中文提示，允许重试
    end
```

#### 4.2 发消息 → 流式回复（F-MB-04/05）

```mermaid
sequenceDiagram
    participant M as 手机 App
    participant R as relay-server
    participant H as Harness(RelayClient)
    participant T as TurnManager/Driver

    M->>R: rpc {id, method:"send_message", params:{sessionId, text}}
    R->>H: 路由到绑定设备的 desktop 连接
    H->>T: chat.sendMessage(sessionId, {text})
    alt thread 空闲
        T-->>H: 202 {turnId}
        H-->>R: rpc.result {ok:true, result:{turnId}}
        loop 每个 RuntimeEvent（含 sseId）
            T-->>H: hub 事件 turn.started / message.delta / tool.invoked / turn.completed
            H->>R: runtime 帧 {sessionId, sseId, event}（原样透传）
            R->>M: 转发给该设备的所有绑定手机
            M->>M: 按 sseId 去重 → delta 追加气泡 / Markdown 渲染
        end
    else 生成中（409）
        T-->>H: AppError BUSY
        H-->>R: rpc.result {ok:false, error:{code:"BUSY"}}
        R-->>M: 手机输入区显示「生成中…」置灰（F-MB-04）
    end
```

#### 4.3 审批闭环（F-MB-06，决策留在电脑端）

```mermaid
sequenceDiagram
    participant D as Driver(电脑端CLI)
    participant B as PermissionBroker
    participant H as RelayClient
    participant R as relay-server
    participant M as 手机 App

    D->>B: 请求审批（command/path/diff）
    B->>B: 注册 pending，启动 5 分钟超时定时器
    B-->>H: approval.required 事件（hub 广播）
    H->>R: runtime 帧透传
    R->>M: 转发
    M->>M: 会话流插入审批卡片（命令原文完整可见）
    alt 用户点「允许一次」
        M->>R: rpc resolve_approval {approvalId, decision:"allow_once"}
        R->>H: 路由 RPC
        H->>B: broker.respond(approvalId, allow_once)
        B-->>D: 唤醒等待的 Promise，CLI 继续执行
        B-->>H: approval.resolved {decision}
        H->>R: runtime 帧透传 → M 卡片折叠「已允许」
    else 用户点「拒绝」或 5 分钟超时
        B-->>D: deny，turn 中止（本机逻辑不变）
        B-->>H: approval.resolved {deny} → 透传 → M 卡片「已拒绝/已超时拒绝」
    end
```

#### 4.4 断线重连 + 补发（F-MB-09）

```mermaid
sequenceDiagram
    participant M as 手机 App
    participant R as relay-server
    participant H as Harness(RelayClient)

    Note over M,R: 断网 30s（App 侧 WSS 断开，电脑端连接不受影响）
    M->>M: sinceMap 记录各会话已收到的最大 sseId
    loop 指数退避（1s→2s→…→30s 封顶）
        M->>R: 重连 WSS mobile.hello {token}
        R-->>M: mobile.ready {deviceId, online}
    end
    M->>R: rpc events.subscribe {since: {sessionId: sseId}}
    R->>H: 路由 RPC
    H->>H: transcripts.readRuntimeSince(sessionId, since) 逐会话重放缺失段
    loop 缺失事件（按原 sseId）
        H->>R: runtime 帧透传
        R->>M: 转发
        M->>M: 按 sseId 去重后入 store（不丢不重）
    end
    H-->>M: 之后进入实时流
    M->>M: 刷新未读角标；桌面端不在线时 ConnectionBanner 显示「电脑端离线」
```

电脑端 Relay Client 自身断线：同样指数退避重连；重连成功后不需要补发（云端无缓存），期间手机产生的 RPC 返回 `DEVICE_OFFLINE`，UI 提示「电脑端离线」。

### 5. 待明确事项（UNCLEAR）

| # | 事项 | 当前假设 |
|---|------|----------|
| U1 | 云端部署位置 | 原型期本地跑 `relay-server`（默认 8790），正式期部署公网 HTTPS/WSS，仅改 `BOTMAESTRO_RELAY_URL`，代码不变 |
| U2 | 云端重启丢绑定/配对码 | 假设可接受：手机重进提示重新配对；store.ts 预留绑定 JSON 落盘开关（不存 transcript） |
| U3 | 手机 token 泄漏撤销 | 原型期不支持撤销；设备页「解绑」删云端绑定即可使 token 失效 |
| U4 | `events.subscribe` 的 since 为多会话 map，超长历史补发上限 | 假设单会话最多重放 500 条，超出提示「打开桌面端查看完整历史」 |
| U5 | Expo 真机相机权限/国内网络 | 原型以 Expo Web + 手动输码为主要验收路径，扫码为增强 |
| U6 | 多手机绑同一电脑（PRD 非目标） | 云端数据结构已支持一对多，但 P0 只验证一对一 |

---

## Part B · 任务分解

### 6. 依赖包

```
packages/relay-server 新增:
  - ws@^8.18.0: WebSocket 服务端
  - @botmaestro/protocol: workspace:*（信封 schema）
  - zod@^3.24.1: 已有版本对齐
  devDeps: typescript@^5.7.2, tsx, vitest, @types/ws, @types/node

packages/harness 修改:
  + ws@^8.18.0（Relay Client 出站连接）
  + @types/ws（dev）

packages/ui 修改:
  + qrcode@^1.5.4（设置页 QR；devDep 无变化也可自绘）

apps/mobile 新增:
  - expo@~52, react-native@^0.76, expo-router@~4, react@^18.3
  - expo-camera, expo-secure-store, expo-constants, expo-linking
  - zustand@^5
  - react-native-markdown-display@^7
  - @botmaestro/protocol: workspace:*
  devDeps: @types/react, typescript
```

### 7. 任务列表（有序，≤5）

#### T01 · 基础设施 + 协议扩展
- **Source Files**: `pnpm-workspace.yaml`、`package.json`（根脚本）、`packages/protocol/src/relay.ts`（新增）、`packages/protocol/src/index.ts`（修改）、`packages/relay-server/package.json`、`packages/relay-server/tsconfig.json`、`packages/relay-server/src/config.ts`、`packages/relay-server/src/main.ts`（含 `GET /health` 空壳）
- **依赖**: 无
- **验收**: `pnpm i` 通过；`pnpm --filter @botmaestro/protocol typecheck` 通过；`pnpm --filter @botmaestro/relay-server dev` 启动后 `GET /health` 返回 `{ok:true}`；relay.ts 中全部信封/RPC schema 有 Zod 单测（合法/非法各一例）
- **优先级**: P0

#### T02 · 云端 relay-server 完整实现
- **Source Files**: `packages/relay-server/src/store.ts`、`src/pairing.ts`、`src/http.ts`（含 `POST /pairing/claim`）、`src/ws.ts`
- **依赖**: T01
- **验收**: Vitest 集成测试覆盖：①desktop.hello 自动注册并回 desktop.ready；②pairing.created → claim 成功签发 token，重复 claim 410，过期 410；③mobile.hello 鉴权后 rpc 帧正确路由到绑定设备，设备离线回 `DEVICE_OFFLINE`；④runtime 帧按绑定转发到手机；⑤presence 上下线广播
- **优先级**: P0

#### T03 · 电脑端 Relay Client + 桌面接入
- **Source Files**: `packages/harness/src/services/relay/relay-client.ts`、`rpc-handlers.ts`、`event-forwarder.ts`、`packages/harness/src/persistence/relay-credentials.ts`、`packages/harness/src/config.ts`（改）、`app-context.ts`（改）、`main.ts`（改）、`http/routes/settings.ts`（改，加 `/relay/pairing-code`）、`packages/ui/src/components/SettingsModal.tsx`（改）、`packages/ui/src/components/QrCode.tsx`（新增）
- **依赖**: T01
- **验收**: ①`BOTMAESTRO_RELAY_ENABLED=true` 时电脑端自动连出并出现在 relay `/health` 的 online 列表；②六个 RPC（bootstrap/history/send_message/interrupt/resolve_approval/events.subscribe）全部打通本地 harness，`send_message` 忙时回 `BUSY`；③hub 事件带 sseId 透传；④断网重连（杀 relay 再启，30s 内恢复）；⑤桌面设置页可开关 relay、生成 QR + 码；⑥凭据文件权限 0600
- **优先级**: P0

#### T04 · 手机 App 框架 + 连接/配对
- **Source Files**: `apps/mobile/package.json`、`app.json`、`babel.config.js`、`metro.config.js`、`tsconfig.json`、`app/_layout.tsx`、`app/index.tsx`、`app/pair.tsx`、`app/(tabs)/_layout.tsx`、`src/lib/relay-client.ts`、`src/lib/store.ts`、`src/lib/settings.ts`、`src/components/ConnectionBanner.tsx`、`src/theme.ts`
- **依赖**: T01（类型）、T02（联调需云端）
- **验收**: ①Expo Web 可启动，`@botmaestro/protocol` 类型在 RN 侧正常 import；②手动输码走通 claim → 存 SecureStore → 进主 Tab；③重连指数退避生效，ConnectionBanner 三态正确；④「退出登录」清 token 回配对页
- **优先级**: P0

#### T05 · 手机核心页面 + 端到端集成
- **Source Files**: `apps/mobile/app/(tabs)/sessions.tsx`、`app/(tabs)/devices.tsx`、`app/(tabs)/me.tsx`、`app/session/[sessionId].tsx`、`app/settings.tsx`、`src/components/ApprovalCard.tsx`、`MessageBubble.tsx`、`ToolChip.tsx`
- **依赖**: T03、T04
- **验收**（对齐 PRD §8）: ①bootstrap 渲染项目/会话列表含未读与审批红标；②进入会话拉历史 + events.subscribe；③≥10 轮流式对话 delta 逐字渲染、Markdown/代码块正常；④生成中输入区置灰，409→「生成中…」提示；⑤审批卡片出现→允许后 Bot 继续/拒绝后中止，卡片状态折叠正确；⑥停止按钮中断 turn；⑦断网 30s 恢复补发不丢不重（按 sseId）；⑧设备页显示在线状态并可解绑；⑨Expo Web 全流程回归通过
- **优先级**: P0

### 8. 共享知识（跨文件约定）

1. **信封**：一切 relay 通信帧 = `{ v: 1, kind, ... }`，schema 只在 `protocol/src/relay.ts` 定义，三端 import，禁止各自手写类型。
2. **RuntimeEvent 原样透传**：`runtime` 帧内 `event` 字段不做云端解析/改写；手机按 `event.type` 分支渲染，与桌面 UI（`chat-items.ts`）同一事件语义。
3. **补发游标**：per-session 单调 `sseId`（EventHub 既有）；手机 store 每次写入 runtime 帧前按 sseId 去重并更新 `sinceMap`。
4. **错误码**（`rpc.error.error.code`，全大写蛇形）：`BUSY`（409 生成中）、`VALIDATION`、`DEVICE_OFFLINE`、`UNAUTHORIZED`、`NOT_FOUND`、`PAIRING_CODE_EXPIRED`、`PAIRING_CODE_USED`、`INTERNAL`；`message` 一律中文（对齐现有 error-handler）。
5. **命名**：RPC method 用 snake_case；帧 kind 用点分小写（`desktop.hello`）；文件名 camelCase（对齐 harness services 现状）。
6. **安全红线**：手机与云端**永不**接触 transcript 文件、引擎 CLI、审批规则表；一切执行路径只存在于电脑端 `ctx` 服务内。`allow_dir` 决策不在手机端提供。
7. **凭据**：`deviceToken`/`mobileToken` 均为 32 字节 hex；手机端只进 SecureStore；电脑端凭据文件 0600。
8. **原型运行矩阵**：`pnpm dev:relay`（8790）+ `pnpm dev`（harness 8799，RELAY_ENABLED=true）+ `pnpm --filter mobile web`；三者齐备即验收路径，真机运行不改变代码结构。

### 9. 任务依赖图

```mermaid
graph TD
    T01[T01 基础设施+协议扩展] --> T02[T02 relay-server 实现]
    T01 --> T03[T03 电脑端 Relay Client]
    T01 --> T04[T04 手机 App 框架+配对]
    T02 --> T05[T05 手机核心页面+端到端集成]
    T03 --> T05
    T04 --> T05
```

---

*实现顺序建议：T01 → T02/T03 并行 → T04 → T05（T05 是唯一端到端联调任务）。API/信封 breaking change 须同步 bump `protocol` 版本。*
