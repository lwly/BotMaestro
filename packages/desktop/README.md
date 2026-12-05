# @botmaestro/desktop

Electron 壳（F-DESK-01/02/03/04）：主进程 spawn Harness，`waitForHealth` 后加载与 Web 相同的 UI（`packages/ui` 构建产物，由 Harness 静态托管）。

本机安装、Web 上手与端口说明见仓库根 [README.md](../../README.md)；内测清单见 [docs/INTERNAL-TEST.md](../../docs/INTERNAL-TEST.md)；UI 包见 [../ui/README.md](../ui/README.md)。

## 本地启动

先构建 UI + Harness，再开桌面壳：

```bash
# 仓库根目录（Node >= 20）
pnpm install
pnpm desktop:dev
# 等价：分别 build ui / harness / desktop 后 start
```

默认按运行身份分流：打包版（DMG/Electron，`app.isPackaged`）打开 `http://127.0.0.1:8799`（production profile）；仓库直跑 `pnpm desktop:dev` 打开 `http://127.0.0.1:8800`（dev profile，数据目录 `~/.botmaestro-dev`），与打包版互不干扰。环境变量与 CLI 一致：

| 变量 | 含义 |
|------|------|
| `BOTMAESTRO_PROFILE` | 运行身份 `production` / `dev`（默认按 `app.isPackaged` 推断） |
| `BOTMAESTRO_HOST` / `BOTMAESTRO_PORT` | Harness 绑定（默认按 profile：production `127.0.0.1:8799`、dev `127.0.0.1:8800`） |
| `BOTMAESTRO_DATA_DIR` | 数据目录（默认按 profile：`~/.botmaestro` / `~/.botmaestro-dev`） |
| `BOTMAESTRO_HARNESS_ENTRY` | 覆盖 Harness 入口 `main.js` |
| `BOTMAESTRO_UI_DIST` | 覆盖 UI 静态目录 |
| `BOTMAESTRO_NODE_BIN` | 覆盖用于 spawn 的 `node` |

## 单实例 / 菜单 / 退出

- `requestSingleInstanceLock()`：二次启动 focus 已有窗口
- mac：About / 标准 Edit / Quit（F-DESK-03）；**不强制托盘**，菜单栏行为与 Desktop 一致
- `before-quit`：对 Harness 子进程 `SIGTERM`，超时后 `SIGKILL`

## 密钥（F-SET-05 / M3-Keychain）

- 主进程用 Electron `safeStorage` 加密引擎 API Key，落盘文件为 `userData/engine-secrets.enc.json`（仅密文）。
- Preload 仅暴露 `botmaestroDesktop.secrets.{isAvailable,status,set,clear}`（allowlist：`cursor` → `CURSOR_API_KEY`）；无任意文件/shell IPC。
- Spawn Harness 时注入解密后的 env；设置页同时 `PATCH /settings` 的 `engineApiKeys` 对齐会话内注入（Harness **不**把密钥写入 `settings.json`）。
- **降级**：`safeStorage.isEncryptionAvailable() === false` 时拒绝持久化（不明文落盘），UI 回退为会话内注入并提示。

## Win 托盘（F-DESK-04 / M3-Tray P1）

平台守卫：`isWinTrayEnabled()` 仅在 `win32` 创建 `Tray`（见 `src/tray.ts`）。本机为 mac/Linux 时不会挂托盘，单实例与 mac 菜单不受影响。

| 行为 | 说明 |
|------|------|
| 最小化 / 关闭主窗口 | 隐藏到托盘（不退出进程）；托盘「退出」或菜单 Quit 才真正退出 |
| 托盘菜单 | 粗状态「Harness：运行中 / 已退出」；显示/隐藏主窗口；一键重启 Harness；退出 |
| 双击托盘图标 | 切换显示/隐藏主窗口 |
| Harness 崩溃 | 状态切到「已退出」+ 对话框一键重启（对齐 TECH §11.2） |

图标：`assets/tray-icon.png`（随 `electron-builder` `files` 打进包）。无 Win 环境时以单元测试 + 平台守卫为准验收；真机请在 Windows 10/11 上跑 `pnpm desktop:dev` / 安装包验证托盘。

非目标：云同步密钥；自动更新（F-DESK-05 P2）。

## 本机打包

```bash
pnpm desktop:pack
# 等价：构建 ui/harness/desktop 后 electron-builder --dir
# （脚本名 pack:dir，避免与 pnpm pack 冲突）
```

产物目录（相对本包）：

- macOS：`packages/desktop/release/mac` 或 `mac-arm64` / `mac-x64`
- Windows：`packages/desktop/release/win-unpacked`
- 安装包（`pnpm --filter @botmaestro/desktop run dist:app`）：同目录下的 `.dmg` / `.exe`

`extraResources` 会带上 `harness/dist` 与 `ui/dist`。开发机上的 `--dir` 产物仍优先用 monorepo 内已安装依赖的 Harness（避免 resources 内缺 `node_modules`）。完整离线自包含 Harness（含 drivers 依赖树）可作为后续加固项。

## Win / mac 交叉构建注意点

- **在目标 OS 上打对应包最稳**：mac 上打 `.dmg`、Windows 上打 NSIS。
- **mac → win**：可装 wine 后让 electron-builder 打 win 目标，但签名/驱动与原生模块风险高；CI 建议用 `windows-latest` runner。
- **win → mac**：无法可靠交叉出可签名的 macOS `.app`；需 macOS runner 或本机 Mac。
- **Apple 公证 / Windows 代码签名**：未在本包默认开启；发正式版前自行配置 `CSC_LINK` 等。
- Electron 与原生依赖版本需与目标 arch（arm64 / x64）一致；Apple Silicon 上打 x64 需显式 `--x64`。
