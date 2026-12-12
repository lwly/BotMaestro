# 部署文档

BotMaestro 的四种部署形态、环境变量清单、健康自检与常见问题。

## 部署形态总览

| 形态 | 组件 | 端口 | 适用场景 |
|------|------|------|----------|
| ① 本机单端口（推荐） | Harness（托管 UI） | `8799` | 个人日常使用，最简 |
| ② Electron 桌面应用 | 主进程 spawn Harness | 系统窗口 | 不想开浏览器的桌面体验 |
| ③ 开发模式（全链路） | Harness + Vite UI + relay + mobile | `8799/5173/8790/5174` | 联调电脑端 + 手机端 |
| ④ 远程指挥（生产） | relay-server（公网 WSS）+ Harness + 手机 App | `8790` 对外 | 手机远程指挥家里/公司电脑 |

## 环境要求

- **Node.js ≥ 20**（仓库内测试基线为 22）
- **pnpm 9**（`packageManager: pnpm@9.15.0`）

```bash
corepack enable && corepack prepare pnpm@9.15.0 --activate
# 或：npm i -g pnpm@9
```

引擎（按需）：Codex / Cursor Agent / CodeBuddy / dsh 本机 CLI 已安装即可被探测。dsh 不使用 API Key。

## 安装与构建

```bash
git clone <本仓库>
cd BotMaestro
pnpm install
pnpm build          # 全量构建（protocol → drivers → harness → ui …）
```

> 注意：`@botmaestro/protocol` 被其余包以 `dist` 产物引用。改动 protocol 后必须先 `pnpm --filter @botmaestro/protocol build`，否则 harness/relay-server 热重启时会报导出缺失。

---

## 形态一：本机单端口

```bash
pnpm serve:prod     # = pnpm build && BOTMAESTRO_SERVE_UI=true node packages/cli/dist/cli.js serve
```

打开 **http://127.0.0.1:8799** 即可（UI 由 Harness 静态托管，无需 Vite）。数据落在 `~/.botmaestro`。

## 形态二：Electron 桌面应用

```bash
pnpm desktop:dev    # 开发调试
pnpm desktop:pack   # 本机平台打包 → packages/desktop/release/
```

产物位置：macOS `release/mac-arm64|mac-x64/`，Windows `release/win-unpacked/`。主进程自动 spawn Harness 并等健康检查通过后加载 UI。

> Electron 依赖下载被墙时：`export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。

## 形态三：开发模式（全链路联调）

```bash
pnpm dev:relay      # 云端中转 relay-server → 0.0.0.0:8790（ws /ws，health /health）
pnpm dev        # Harness → 127.0.0.1:8799（远程指挥默认关闭，配对时按需连接 relay）
pnpm dev:ui         # Web 管理面板（Vite） → 127.0.0.1:5173（API 代理 :8799）
pnpm dev:mobile-uniapp   # 手机端 uni-app H5 → http://localhost:5174（Vite；5173 被 UI 占用自动顺延）
```

> **环境变量全名是 `BOTMAESTRO_RELAY_ENABLED`**（不是 `RELAY_ENABLED`）；默认关闭，生成配对码时按需启用，设为 `true`/`1` 可启动即连接。

手机端两种打开方式：

1. 浏览器访问 http://localhost:5174（uni-app H5 版）；
2. 真机：`pnpm build:mobile-uniapp` 出 App 包（uni-app 打包），或 HBuilderX 导入 `apps/mobile-uniapp` 真机运行。

## 形态四：远程指挥（生产）

### 1. 部署云端 relay-server

```bash
pnpm --filter @botmaestro/relay-server build
RELAY_HOST=0.0.0.0 RELAY_PORT=8790 pnpm --filter @botmaestro/relay-server start
# 等价：node packages/relay-server/dist/main.js
```

对外暴露 `:8790`（WSS 场景前面挂 Nginx/Caddy 做 TLS 终结，升级转发到 `/ws`）。relay **纯内存不落盘**，无数据库依赖，可任意水平重启（代价见下文「内存态」）。

### 2. 电脑端 Harness 连云端

```bash
BOTMAESTRO_RELAY_URL=wss://relay.example.com/ws \
BOTMAESTRO_RELAY_DEVICE_NAME=我的电脑 \
node packages/cli/dist/cli.js serve
```

### 3. 手机端配对

1. 电脑端 Web 面板 → 设置 → 远程指挥 → **生成手机配对码**（6 位，5 分钟有效，一次性）；
2. 手机 App 输入配对码 → 换取 `mobileToken`（本地安全存储）→ WebSocket 直连云端；
3. 之后手机可：查看会话、发消息、中断生成、审批裁决；断线按 sseId 水位自动补发。

### 安全模型（U1/U4）

- 三级令牌：配对码（一次性）→ deviceToken（电脑端）→ mobileToken（手机端）；
- 审批裁决与 CLI spawn 全部留在电脑端本机执行，云端只做信封透传不解析业务数据；
- **relay 内存态**：云端重启 = 配对码、手机绑定全部丢失。电脑端会自动重连注册；手机端令牌失效后 App 自动清凭据回配对页，重新配对一次即可。

---

## 环境变量总表

### Harness（含 CLI）

默认值按运行身份（profile）分流：`BOTMAESTRO_PROFILE=production`（打包版）与历史行为一致；未设置时默认 dev（仓库直跑场景）。显式 env 优先于 profile 默认值。

| 变量 | production 默认 | dev 默认 | 说明 |
|------|-----------------|----------|------|
| `BOTMAESTRO_PROFILE` | `production` | `dev` | 运行身份（打包版由 Electron 按 `app.isPackaged` 注入） |
| `BOTMAESTRO_HOST` | `127.0.0.1` | `127.0.0.1` | HTTP 监听地址 |
| `BOTMAESTRO_PORT` | `8799` | `8800` | HTTP 端口 |
| `BOTMAESTRO_DATA_DIR` | `~/.botmaestro` | `~/.botmaestro-dev` | 数据目录 |
| `BOTMAESTRO_SERVE_UI` | `true` | `true` | 由 Harness 静态托管 UI dist |
| `BOTMAESTRO_UI_DIST` | `packages/ui/dist` | `packages/ui/dist` | UI 产物路径 |
| `BOTMAESTRO_LOG_LEVEL` | `info` | `info` | 日志级别 |
| `BOTMAESTRO_RELAY_ENABLED` | `false` | `false` | **默认关闭远程指挥；`true`/`1` 启动即连接**（配对码入口会按需启用） |
| `BOTMAESTRO_RELAY_URL` | `ws://127.0.0.1:8790/ws` | `ws://127.0.0.1:8791/ws` | 云端 WSS 地址（生产换 `wss://`） |
| `BOTMAESTRO_RELAY_DEVICE_NAME` | hostname | hostname | 电脑端在云端注册的设备名 |
| `BOTMAESTRO_SYNC_MODE` | `mock` | `mock` | `remote` 走远程账号同步 |
| `BOTMAESTRO_SYNC_MOCK_DIR` | `~/.botmaestro-sync-mock` | `~/.botmaestro-dev-sync-mock` | mock 双设备模拟目录 |
| `BOTMAESTRO_SYNC_BASE_URL` | — | — | remote 同步服务地址 |
| `BOTMAESTRO_DEEPSEEK_DSH_BIN` | `dsh` | `dsh` | dsh 可执行文件路径 |
| `BOTMAESTRO_DAEMON_SOCKET` | `<dataDir>/daemon/daemon.sock` | `<dataDir>/daemon/daemon.sock` | daemon Unix socket（从数据目录派生） |

### relay-server

| 变量 | production 默认 | dev 默认 | 说明 |
|------|-----------------|----------|------|
| `RELAY_HOST` | `0.0.0.0` | `0.0.0.0` | 监听地址 |
| `RELAY_PORT` | `8790` | `8791` | 端口（ws `/ws`，health `/health`；部署脚本显式固定 8790） |
| `RELAY_DATA_DIR` | `~/.botmaestro/relay-server` | `~/.botmaestro-dev/relay-server` | enroll-token 等落盘目录（可被 `BOTMAESTRO_DATA_DIR` 联动派生） |

### mobile（开发）

| 变量 | 说明 |
|------|------|
| 无强制变量 | 云端地址默认 `http://127.0.0.1:8790`；App「设置」页可覆盖（远程部署填 `ws(s)://host/ws`） |

## 健康检查与自检

```bash
curl -s http://127.0.0.1:8799/health            # Harness：引擎/会话概况
curl -s http://<relay>:8790/health              # 云端：{ ok, devices, online, mobiles }
pnpm exec botmaestro doctor                     # 引擎探测 / 数据目录可写 / Harness 健康
pnpm typecheck && pnpm test                     # 类型检查 + 全仓测试
```

`/health` 中 `devices` 为已注册电脑端数、`online` 为当前在线、`mobiles` 为已绑定手机数。

## 常见问题（FAQ）

| 现象 | 原因与处理 |
|------|-----------|
| 管理面板「远程指挥：未启用」 | 这是默认状态；生成配对码会自动启用，或设置 `BOTMAESTRO_RELAY_ENABLED=true` 启动即连接 |
| 手机配对报「网络异常」 | Web 端跨端口调 relay 被浏览器同源策略拦截——relay-server 已内置 CORS（反射 Origin），自建反代需放行 `OPTIONS` 与 `Access-Control-Allow-Origin` |
| 配对码报「不存在/已使用/已过期」 | 配对码一次性且 5 分钟过期；relay 重启后内存清空，重新生成即可 |
| 云端重启后手机全部掉线 | 内存态设计：电脑端自动重连，手机需重新配对（令牌失效 App 会自动回配对页） |
| 改了 protocol 后 harness/relay 崩 `does not provide an export` | protocol 被以 `dist` 引用，先 `pnpm --filter @botmaestro/protocol build` |
| Electron 打包拉不动依赖 | `export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` |
| 手机端新建会话按钮置灰 | 电脑端没有任何 Bot/小队，先在 Web 面板创建 |

## 设计文档

- 架构与协议：[TECH.md](TECH.md)（relay 信封协议 §3）、[SERVER.md](SERVER.md)
- 手机端：[mobile-PRD.md](mobile-PRD.md)、[mobile-TECH.md](mobile-TECH.md)
- 内测门禁：[INTERNAL-TEST.md](INTERNAL-TEST.md)
