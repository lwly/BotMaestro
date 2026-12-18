**像微信一样管一支本地 AI 团队。**

BotMaestro 是开源的本机多智能体工作区。你像给同事派活一样，把任务交给已经在用的编码智能体——它自己接手、边做边流式汇报，做完交回来。执行全在你的电脑上，不绑定任何厂商。

A local chat workspace for the coding CLIs you already run — Codex, Cursor, CodeBuddy, and dsh. The agents stay on your machine. [English intro](docs/ANNOUNCE.md#english).

![工程助手在「工作」项目里回复第一句话](docs/screenshot.png)

[![CI](https://github.com/lwly/BotMaestro/actions/workflows/ci.yml/badge.svg)](https://github.com/lwly/BotMaestro/actions/workflows/ci.yml)

## 马上跑起来

需要 Node.js 20 或以上。一条命令，然后打开 http://127.0.0.1:8799 。默认走内置 mock，不用先登录任何 CLI。

```bash
git clone --depth 1 https://github.com/lwly/BotMaestro.git && cd BotMaestro && corepack enable && corepack prepare pnpm@9.15.0 --activate && pnpm install && pnpm serve:prod
```

左栏选「工作 → 工程助手」，发一句话。开发热更新、桌面端和手机远程见[开始使用](#开始使用)。

---

## BotMaestro 是什么

你手上已经同时开着 Codex、Cursor Agent，还有另外几个智能体。每一个都关在自己的终端标签页里，会话一关就什么都不记得，同一段上下文你今天已经讲到第四遍。结果是智能体越加越多，你越忙。

BotMaestro 把这些智能体收进同一个聊天工作区。左侧是项目和会话，中间是对话；Bot 有独立人格与引擎，小队指定队长接单。人设、项目共享指令和队长分派说明会写进发给引擎的提示词。底层由本机 Harness 统一拉起 CLI、归一化流式事件。

**默认数据留在本机。** 手机远程指挥时，云端只转发信封；对话正文在电脑和手机之间加密，中转看不到内容。CLI 始终在电脑端拉起。审批卡片只在驱动发出 `approval.required` 时出现（目前是 mock driver）。Codex、Cursor、CodeBuddy、dsh 的真实 CLI 走各自的权限模式，BotMaestro 不会替它们拦截 Shell 或写文件。Cursor 非交互模式加了 `--trust`，否则工作区信任弹窗会直接失败。

### 什么时候用 BotMaestro

适合这些情况：

- **同时用多种智能体 CLI**——Codex、Cursor Agent、CodeBuddy、dsh——希望所有 Bot 在一个聊天界面里，而不是每家供应商各开一个终端。
- **智能体要跑在你能掌控的机器上**，用的是你已经登录好的工具账号，代码和密钥不出门。
- **需要一支专岗阵容**：工程助手改仓库、评审 Bot 只读分析、文档 Bot 写片段；或者编成小队，只对队长下需求。
- **离开电脑也要指挥**：通勤路上用手机看会话、发消息、点审批，执行仍留在家里那台机器上。

这些情况可能不需要它：

- 你只要一个终端里并排几个 agent，外加 diff 查看器和 worktree：本地 worktree 管理工具更合适。
- 你想用供应商在自家云端沙箱里运行的智能体，不想在本机装任何 CLI。
- 你要的是冲刺、周期、路线图或工单系统：BotMaestro 有项目和会话，但没有甘特图或看板工作流。

---

## 组一支队伍

*Codex、Cursor、CodeBuddy、dsh——不用挑一个，全都招进来。*

- **[你已经在用的智能体 CLI](#支持的引擎) →** Codex、Cursor Agent、CodeBuddy、dsh。
- **Bot 也是联系人 →** 起个名字、选个引擎、写好人设，它就出现在会话列表里。可以勾选本机技能和 MCP。
- **这一轮再带上 →** 输入框打 `/`，只给这一条消息引入技能或 MCP。MCP 交给 Cursor、Codex、CodeBuddy；dsh 只用技能正文。
- **小队 →** 多 Bot 混编，指定队长；你只跟队长说话，由队长协调成员。
- **你自己的机器 →** 它们的「工位」就是你的电脑。Harness 在本机拉起 CLI，代码不出门。

## 把活交出去

*一开始只是会话里的一句话，最后变成一次带审批的本机执行。*

- **项目 →** 工作 / 个人分开。每个项目有自己的工作目录和共享指令，会话互不串话。
- **会话 →** 在某个项目下，选一个 Bot 或一支小队开聊。同一对象可开多个会话，上下文隔离。
- **小队下单 →** 用户只找队长；队长分派、成员回报，气泡按成员区分。
- **远程指挥 →** 手机配对后可查看会话、发消息、中断生成、裁决审批——人在外面，活在本机跑。

## 看得见，也管得住

*这活哪个 Bot 动过？它到底要跑什么命令？点开那张审批卡片。*

- **流式对话 →** 统一 Runtime 事件（`message.delta` / `turn.completed`，mock 下还有 `approval.required`），切换会话不丢生成中的状态。
- **审批卡片 →** mock driver 会发出 `approval.required`，电脑和手机用同一张卡片，超时默认拒绝。真实 CLI 不产生这个事件，Allow / Deny 不会拦住它们自己的命令和写文件。
- **中断 →** 生成中可停止当前 turn；同会话忙碌时拒绝重复发送。
- **执行日志 →** 会话 transcript 落在本机 NDJSON，工具步骤可回看。
- **引擎探测 →** `botmaestro doctor` 检查本机 CLI 是否安装、是否登录、数据目录是否可写。

## 整套都归你

*你的机器、你的 CLI 账号、你的数据目录。真实引擎的命令权限由该 CLI 自己的策略决定。*

- **数据在本机 →** 默认 `~/.botmaestro`：项目、Bot、小队、会话、审批审计。
- **Web、桌面端、手机端 →** 同一套对话。Web 连本机 Harness；Electron 自己拉起 Harness；手机经 relay 远程指挥。
- **CLI 与 API →** `botmaestro serve` / `doctor`；Harness 提供 REST + SSE，契约在 OpenAPI。
- **密钥不进前端持久化 →** Web 会话内注入；Electron 用系统钥匙串加密落盘。Harness 不把密钥写入 `settings.json`。

---

## 开始使用

| | Web | 桌面端 | 远程指挥 |
| --- | --- | --- | --- |
| 是什么 | 浏览器打开管理面板，连本机 Harness | Electron 应用，主进程自动拉起 Harness | 手机 App 经云端 relay 指挥家里/公司的电脑 |
| 数据在哪里 | `~/.botmaestro` | 同上 | 仍在电脑端；relay 只透传信封，纯内存不落盘 |
| 智能体在哪里运行 | 跑 Harness 的这台电脑 | 桌面端所在的电脑 | 已配对的那台电脑 |
| 适合 | 开发联调、日常浏览器使用 | 不想开浏览器 | 离开电脑后仍要看会话、发消息、点审批 |

唯一的前提（真实引擎，不是 mock）：跑智能体的那台机器上，得装好、登录好至少一个[受支持的引擎](#支持的引擎)。BotMaestro 负责驱动它们，但不替你安装。首次上手可以用内置 mock Driver，**不必先登录 CLI**。

### 环境

- **Node.js ≥ 20**
- **pnpm 9**（仓库声明 `packageManager: pnpm@9.15.0`）

```bash
node -v   # v20+
corepack enable && corepack prepare pnpm@9.15.0 --activate
```

### 安装

上面的[一条命令](#马上跑起来)会克隆仓库、安装依赖并在 `:8799` 托管页面。只想热更新时，装好依赖后改用 `pnpm dev:web`。

### 十分钟跑通第一句对话

默认写入种子数据：项目「工作 / 个人」、Bot「工程助手 / 代码评审」、小队「研发小队」。Codex 默认走 mock Driver，无需本机已登录 CLI 即可完成首轮对话。

已经执行过上面的一条命令时，打开 **http://127.0.0.1:8799** 即可。开发热更新：

```bash
# 可选：隔离开发数据（默认 ~/.botmaestro）
export BOTMAESTRO_DATA_DIR=/tmp/botmaestro-dev

pnpm dev:web
```

1. 浏览器打开 **http://127.0.0.1:5173**（Vite；API 代理到 Harness `:8799`）。单端口试用则是 **http://127.0.0.1:8799**
2. 左侧选项目「工作」→ 会话「工程助手」
3. 输入任意消息发送，等待流式回复

自检：

```bash
pnpm --filter @botmaestro/cli build
pnpm exec botmaestro doctor
curl -s http://127.0.0.1:8799/health
```

审批试玩：向 Bot 发送「请执行审批测试」，UI 会出现审批卡片。

其他形态：

```bash
pnpm serve:prod          # 全量 build 后单端口托管 UI → http://127.0.0.1:8799
pnpm desktop:dev         # 构建 UI + Harness 后启动 Electron
pnpm desktop:pack        # 本机平台打包到 packages/desktop/release/
```

生产部署、环境变量与 FAQ 见 [docs/DEPLOY.md](docs/DEPLOY.md)。

### 远程指挥（手机 App）

手机远程查看会话、下发消息与审批。最小链路：relay-server（`:8790`）+ Harness（默认开启 relay）+ 手机输入 6 位配对码。

```bash
pnpm dev:relay
pnpm dev
pnpm dev:mobile-uniapp   # 浏览器开 http://localhost:5174；真机用 HBuilderX / 打包运行
```

1. 电脑端设置 → 远程指挥 → **生成手机配对码**（6 位，5 分钟有效，一次性）
2. 手机 App 输入配对码，换取本地令牌并直连 relay
3. 之后可：查看会话、发消息、中断生成、审批裁决；断线按水位自动补发

安全模型：一次性配对码 → 三级令牌；执行全留电脑端。relay 纯内存，重启后手机需重新配对。公网请在前面挂 TLS（WSS）。详见 [docs/DEPLOY.md](docs/DEPLOY.md)。

---

## 支持的引擎

BotMaestro 不自带模型，也不对接大模型 API。它只拉起你已经装好的智能体 CLI。换引擎就是给 Bot 改一个下拉框。Harness 会探测本机已安装的引擎，同一个工作区里不同 Bot 可以用不同引擎。

| 引擎 | 探测 / 接入 | Driver |
| --- | --- | --- |
| OpenAI Codex | `codex --version`、`codex doctor` | `@botmaestro/driver-codex` |
| Cursor Agent | `agent --version`（兼容 `cursor agent`） | `@botmaestro/driver-cursor` |
| CodeBuddy | `codebuddy -V` | `@botmaestro/driver-codebuddy` |
| dsh | `dsh -V` | `@botmaestro/driver-deepseek` |
| Devin | `devin --version`、`devin auth status` | `@botmaestro/driver-devin` |
| Claude Code | `claude --version` | `@botmaestro/driver-claude` |
| OpenCode | `opencode --version` | `@botmaestro/driver-opencode` |
| Kiro | `kiro-cli --version` | `@botmaestro/driver-kiro` |
| GitHub Copilot | `copilot --version` | `@botmaestro/driver-copilot` |
| Qoder | `qoder --version` | `@botmaestro/driver-qoder` |
| Qoder CN | `qodercn --version` | `@botmaestro/driver-qodercn` |
| Grok Build | `grok --version` | `@botmaestro/driver-grok` |
| Gemini CLI | `gemini --version` | `@botmaestro/driver-gemini` |

登录 / 鉴权：

- **Codex**：`codex login`；`codex doctor` 报告 auth。
- **Cursor**：`CURSOR_API_KEY` 或 `agent login`。
- **CodeBuddy**：非交互用 `-p`；权限由 `--permission-mode` 控制（不默认 `-y`）。
- **dsh**：登录和模型由 CLI 自己管。`BOTMAESTRO_DEEPSEEK_DSH_BIN` 可指定可执行文件。
- **Devin**：`devin auth login`；非交互用 `--print`，默认 `smart` 权限模式。`BOTMAESTRO_DEVIN_BIN` 可指定可执行文件，`BOTMAESTRO_DEVIN_PERMISSION_MODE` 可覆盖权限模式。
- **Claude Code**：`claude /login`；非交互用 `-p --output-format stream-json --verbose`，默认 `default` 权限模式。`BOTMAESTRO_CLAUDE_BIN` 可指定可执行文件，`BOTMAESTRO_CLAUDE_PERMISSION_MODE` 可覆盖权限模式。
- **OpenCode**：默认 zen 免登录网关，`opencode auth login` 可配自选 provider；非交互用 `opencode run --format json`，权限请求自动拒绝。`BOTMAESTRO_OPENCODE_BIN` 可指定可执行文件。
- **Kiro**：`kiro-cli login` 或 `KIRO_API_KEY`（headless API key）；非交互用 `kiro-cli chat --v3 --no-interactive --output-format stream-json`。`BOTMAESTRO_KIRO_BIN` 可指定可执行文件，`BOTMAESTRO_KIRO_TRUST_TOOLS`（`all` 或逗号分隔工具清单）控制工具信任，缺省不信任。
- **GitHub Copilot**：`copilot login` 或 `COPILOT_GITHUB_TOKEN`；非交互用 `copilot -p --output-format json`。`BOTMAESTRO_COPILOT_BIN` 可指定可执行文件，`BOTMAESTRO_COPILOT_ALLOW_TOOLS`（`all` 或逗号分隔工具清单）映射 `--allow-all-tools` / `--allow-tool`，缺省不信任。
- **Qoder**：`QODER_PERSONAL_ACCESS_TOKEN` / `QODER_SERVICE_ACCOUNT_KEY` 或 `qoder /login`；非交互用 `qoder -p --output-format stream-json`，登录状态走 `qoder status -o json`。`BOTMAESTRO_QODER_BIN` 可指定可执行文件，`BOTMAESTRO_QODER_PERMISSION_MODE` 可覆盖权限模式。
- **Qoder CN**：国内版独立二进制 `qodercn`，账号与海外版不通；`QODERCN_PERSONAL_ACCESS_TOKEN` / `QODERCN_SERVICE_ACCOUNT_KEY` 或 `qodercn /login`。非交互与权限控制同 Qoder，`BOTMAESTRO_QODERCN_BIN` / `BOTMAESTRO_QODERCN_PERMISSION_MODE` 同名映射。
- **Grok Build**：`grok login` 或 `XAI_API_KEY`；非交互用 `grok -p --output-format streaming-json`（流式 schema 未公开，进程退出即完成）。`BOTMAESTRO_GROK_BIN` 可指定可执行文件，`BOTMAESTRO_GROK_ALLOW_RULES`（`all`/`yolo` 或逗号分隔规则）映射 `--always-approve` / `--allow=`。
- **Gemini CLI**：交互式 Google OAuth 或 `GEMINI_API_KEY`；非交互用 `gemini -p --output-format stream-json`。`BOTMAESTRO_GEMINI_BIN` 可指定可执行文件，`BOTMAESTRO_GEMINI_APPROVAL_MODE`（default/auto_edit/yolo/plan）可覆盖审批模式。

未安装或未登录时 UI 友好降级，不会把整个工作区打挂。各引擎探测命令与 fixture 见 [docs/engines/](docs/engines/README.md)。

---

## 常用命令

| 命令 | 作用 |
|------|------|
| `pnpm install` | 安装 monorepo 依赖 |
| `pnpm dev:web` | Harness `:8800`（dev profile）+ Vite UI `:5173`（开发热更新） |
| `pnpm dev` | 仅 Harness（dev profile，`:8800`） |
| `pnpm dev:relay` | 云端中转 relay-server `:8791`（dev profile） |
| `pnpm dev:ui` | 仅 Web 管理面板 |
| `pnpm dev:mobile-uniapp` | 手机端 uni-app H5（`:5174`） |
| `pnpm serve:prod` | 全量 build 后单端口托管 UI → **http://127.0.0.1:8799** |
| `pnpm desktop:dev` / `pnpm desktop:pack` | Electron 开发 / 本机打包 |
| `pnpm typecheck` / `pnpm test` | 类型检查 / 全仓测试 |
| `pnpm m4:internal` | M4 内测：typecheck + `m1-gate` + `m2-gate` |
| `pnpm m5:gate` | M5 安全/双设备门禁 |
| `botmaestro doctor` | 本机引擎 probe、数据目录可写、Harness `/health` |
| `botmaestro serve` | 仅启动 Harness |

---

## 端口与数据目录

运行身份（`BOTMAESTRO_PROFILE`）决定默认端口与数据目录，dev（仓库直跑）与打包版（DMG/Electron）完全隔离，互不干扰：

| 项 | production（打包版） | dev（仓库直跑） | 环境变量 |
|----|----------------------|-----------------|----------|
| Harness HTTP | `127.0.0.1:8799` | `127.0.0.1:8800` | `BOTMAESTRO_HOST` / `BOTMAESTRO_PORT` |
| relay-server | `0.0.0.0:8790` | `0.0.0.0:8791` | `RELAY_HOST` / `RELAY_PORT` |
| 数据目录 | `~/.botmaestro` | `~/.botmaestro-dev` | `BOTMAESTRO_DATA_DIR` |
| mock 同步目录 | `~/.botmaestro-sync-mock` | `~/.botmaestro-dev-sync-mock` | `BOTMAESTRO_SYNC_MOCK_DIR` |
| Vite 开发 UI | `127.0.0.1:5173` | `127.0.0.1:5173` | — |
| uni-app 手机端（H5） | `localhost:5174` | `localhost:5174` | — |

- 未设置 `BOTMAESTRO_PROFILE` 时默认按 dev 处理；打包版由 Electron 按 `app.isPackaged` 注入 `production`。
- 显式 env（`BOTMAESTRO_PORT` 等）优先级高于 profile 默认值。
- production 与历史行为逐值一致：用户数据零迁移、手机端配对不受影响。

数据目录内含 `projects.json`、`sessions.json`、`bots/`、`teams/`、`threads/*.ndjson`、`settings.json`、`approvals/` 等。首次启动由 Harness 写入种子阵容。完整环境变量见 [docs/DEPLOY.md](docs/DEPLOY.md)。

---

## 文档

| 我想…… | 从这里看 |
| --- | --- |
| 今天就让 Bot 回一句 | 上方[十分钟上手](#十分钟跑通第一句对话) · [部署文档](docs/DEPLOY.md) |
| 搞清楚这套系统怎么运转 | [TECH.md](docs/TECH.md) · [SERVER.md](docs/SERVER.md) |
| 项目、会话、小队怎么建模 | [PRD.md](docs/PRD.md) · [项目/会话增量](docs/reviews/PRD-v0.6-projects-sessions.md) |
| 接上本机引擎 | [引擎探测](docs/engines/README.md) · Codex / Cursor / CodeBuddy / dsh |
| 用手机远程指挥 | [mobile-PRD.md](docs/mobile-PRD.md) · [mobile-TECH.md](docs/mobile-TECH.md) |
| 部署在自己的机器上 | [DEPLOY.md](docs/DEPLOY.md)（四种形态 / 环境变量 / FAQ） |
| 用脚本驱动它 | [@botmaestro/cli](packages/cli/README.md) · [OpenAPI](packages/protocol/openapi/openapi.json) |
| 查为什么卡住了 | `botmaestro doctor` · `GET /health` · [内测清单](docs/INTERNAL-TEST.md) |

---

## 架构

```
   Web（浏览器）          桌面端（Electron）         手机（uni-app）
         │                      │                          │
         ▼                      │                          │ WSS
  ┌──────────────┐              │                   ┌──────────────┐
  │ React + Vite │              │                   │ relay-server │
  │ 三栏管理面板  │              │                   │  信封透传     │
  └──────┬───────┘              │                   └──────┬───────┘
         │ HTTP + SSE           │ spawn                    │
         ▼                      ▼                          │
  ┌─────────────────────────────────────────────────────────┘
  │              Harness（Hono · REST + SSE · 本机）
  │   项目 / Bot / 小队 / 会话 / 审批 / 小队编排 / DriverHost
  └─────────────────────────────┬──────────────────────────────
                                │ child_process · stdio
              ┌─────────────────┴──────────────────┐
              │  Codex · Cursor Agent · CodeBuddy · dsh       │
              └────────────────────────────────────┘
```

| 层级 | 技术栈 |
| --- | --- |
| Web | React 19 + Vite + TypeScript |
| 桌面端 | Electron，复用 Web UI；主进程 spawn Harness |
| 手机端 | uni-app（Vue 3），H5 + App |
| Harness | Node ≥ 20、Hono、REST + SSE |
| 中转 | `relay-server`（Node + `ws`，纯内存） |
| 持久化 | JSON 元数据 + NDJSON transcript（`~/.botmaestro`） |
| 智能体 | 本机 Driver 拉起 Codex / Cursor / CodeBuddy / dsh |

**依赖方向：** `protocol` ← `drivers/*` ← `harness` ← `cli` / `ui` / `desktop`。UI 只认统一事件，引擎差异止于 Driver。

### 包速览

| 包 | 说明 |
| --- | --- |
| [@botmaestro/cli](packages/cli/README.md) | `botmaestro serve` / `doctor` |
| [@botmaestro/ui](packages/ui/README.md) | React 三栏 Web UI |
| [@botmaestro/desktop](packages/desktop/README.md) | Electron 壳、钥匙串、Win 托盘 |
| `packages/harness` | 编排、REST、SSE、持久化、relay 客户端 |
| `packages/relay-server` | 远程指挥云端中转 |
| `apps/mobile-uniapp` | 手机指挥端：会话 / 消息 / 审批 |
| `packages/protocol` | 共享类型 / Zod / OpenAPI / relay 信封 |
| `packages/drivers/*` | 四引擎 Driver |

---

## 开发

```bash
pnpm install
pnpm dev:web          # 日常开发
pnpm typecheck
pnpm test
pnpm m4:internal      # 对话 / 编排门禁
pnpm m5:gate          # 安全 / 双设备门禁
```

改动 `packages/protocol` 后必须先 `pnpm --filter @botmaestro/protocol build`：其余包按 `dist` 引用，否则 harness / relay 热重启会报导出缺失。

账号同步（mock）：两 dataDir 共用 `BOTMAESTRO_SYNC_MOCK_DIR` 即可模拟双设备；生产 remote 须 TLS 1.2+（[TECH §19.5](docs/TECH.md)）。门禁与人工勾选见 [docs/INTERNAL-TEST.md](docs/INTERNAL-TEST.md)。

### 非目标

- 不引入 Playwright 全量 E2E（冒烟见 `pnpm m4:internal` / `m5:gate` + 内测人工项）
- 不做公网托管 Harness、远程 VM、多人共用同一本地 CLI 实例
- 定时任务、Webhook、应用市场不在当前范围

---

## 许可证

[MIT](LICENSE)
