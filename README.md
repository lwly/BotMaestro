# BotMaestro

本机多智能体 Bot 编排：Harness（REST + SSE）+ Web UI + 可选 Electron 桌面壳。支持 Codex / Cursor Agent / CodeBuddy 三引擎 Driver。

目标：安装后约 10 分钟内完成首个 Bot 对话（见 [docs/PRD.md](docs/PRD.md) §10）。

## 环境

- **Node.js ≥ 20**
- **pnpm 9**（仓库声明 `packageManager: pnpm@9.15.0`）

```bash
node -v   # v20+
corepack enable && corepack prepare pnpm@9.15.0 --activate
# 或：npm i -g pnpm@9
```

## 安装

```bash
git clone <本仓库>
cd BotMaestro
pnpm install
```

## 10 分钟上手（推荐：Web 开发模式）

默认会写入种子数据：频道「工作 / 个人」、Bot「工程助手 / 代码评审」、小队「研发小队」。Codex 默认走 mock Driver，**无需本机已登录 CLI** 即可完成首轮对话。

```bash
# 可选：隔离开发数据（默认 ~/.botmaestro）
export BOTMAESTRO_DATA_DIR=/tmp/botmaestro-dev

pnpm dev:web
```

1. 浏览器打开 **http://127.0.0.1:5173**（Vite；API 代理到 Harness `:8799`）
2. 左侧选频道「工作」→ Bot「工程助手」
3. 输入任意消息发送，等待流式回复

自检：

```bash
pnpm --filter @botmaestro/cli build
pnpm exec botmaestro doctor
# 或：node packages/cli/dist/cli.js doctor
curl -s http://127.0.0.1:8799/health
```

审批试玩：向 Bot 发送「请执行审批测试」，UI 会出现审批卡片。

## 常用命令

| 命令 | 作用 |
|------|------|
| `pnpm install` | 安装 monorepo 依赖 |
| `pnpm dev:web` | Harness `:8799` + Vite UI `:5173`（开发热更新） |
| `pnpm serve:prod` | 全量 build 后单端口托管 UI（`BOTMAESTRO_SERVE_UI`）→ **http://127.0.0.1:8799** |
| `pnpm desktop:dev` | 构建 UI+Harness 后启动 Electron |
| `pnpm desktop:pack` | 本机平台打包到 `packages/desktop/release/` |
| `pnpm typecheck` / `pnpm test` | 类型检查 / 全仓测试 |
| `pnpm m4:internal` | M4 内测入口：typecheck + `m1-gate` + `m2-gate`（编排既有门禁，不重复实现） |
| `pnpm m5:gate` | M5 安全/双设备门禁：typecheck + `m5-gate` + `sync-flow` |
| `botmaestro doctor` | 本机引擎 probe、数据目录可写、Harness `/health` |
| `botmaestro serve` | 仅启动 Harness（同 CLI 默认命令） |

门禁与内测勾选：见 [docs/INTERNAL-TEST.md](docs/INTERNAL-TEST.md)（`pnpm m4:internal` / `pnpm m5:gate`；与 `m1`/`m2`/`m5-gate` 边界表）。

账号同步（mock）：两 dataDir 共用 `BOTMAESTRO_SYNC_MOCK_DIR` 即可模拟双设备；生产 remote 须 TLS 1.2+（[TECH §19.5](docs/TECH.md)）。

## 端口与数据目录

| 项 | 默认 | 环境变量 |
|----|------|----------|
| Harness HTTP | `127.0.0.1:8799` | `BOTMAESTRO_HOST` / `BOTMAESTRO_PORT` |
| Vite 开发 UI | `127.0.0.1:5173` |（`packages/ui` Vite 配置） |
| 数据目录 | `~/.botmaestro` | `BOTMAESTRO_DATA_DIR` |

数据目录内含 `channels.json`、`bots/`、`teams/`、`threads/*.ndjson`、`settings.json`、`approvals/` 等。首次启动由 Harness `ensureSeedData` 写入种子阵容。

## 包速览

| 包 | 说明 |
|----|------|
| [@botmaestro/cli](packages/cli/README.md) | `botmaestro serve` / `doctor` |
| [@botmaestro/ui](packages/ui/README.md) | React/TS 三栏 Web UI |
| [@botmaestro/desktop](packages/desktop/README.md) | Electron 壳、钥匙串、Win 托盘 |
| `packages/harness` | 编排、REST、SSE、持久化 |
| `packages/protocol` | 共享类型 / Zod / OpenAPI |
| `packages/drivers/*` | 三引擎 Driver |

## 文档

- [docs/PRD.md](docs/PRD.md) — 需求与里程碑（M0–M5）
- [docs/TECH.md](docs/TECH.md) — 进程边界与事件协议
- [docs/SERVER.md](docs/SERVER.md) — Harness 详设
- [docs/M0-STATUS.md](docs/M0-STATUS.md) — 就绪度对照
- [docs/INTERNAL-TEST.md](docs/INTERNAL-TEST.md) — 内测清单
- [docs/engines/](docs/engines/README.md) — 引擎 CLI 探测与 fixture（缺口仅链到此目录，不在本 README 展开）

## 非目标

- 不引入 Playwright 全量 E2E（冒烟见 `pnpm m4:internal` / `m5:gate` + 内测人工项）
- 公网生产账号实名、远程 VM（M5 双设备用本机两 dataDir / 两 Harness）
