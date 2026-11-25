# M0 就绪度对照（2026-11-22）

与「建议的进入方式」逐项对齐。

| 项 | 状态 | 说明 |
|----|------|------|
| pnpm workspace | ✅ | 根目录 + `packages/*`、`packages/drivers/*` |
| `packages/protocol` | ✅ | RuntimeEvent、REST DTO、Zod、OpenAPI 草案 |
| 三引擎 CLI 文档 | ⚠️ | Codex / Cursor / CodeBuddy fixture + 映射表；真机成功流水待登录后覆盖 |
| `GET /health` | ✅ | |
| 单 Bot 发消息 | ✅ | `POST /channels/:cid/bots/:bid/messages` |
| SSE | ✅ | `GET .../events`，15s ping，`?since=` 重放 |
| mock Driver | ✅ | `CodexMockDriver` + NDJSON 持久化 |
| 最小 React UI | ✅ | `packages/ui`（单频道 work · eng，SSE + POST） |
| 小队编排 | ✅ | TeamOrchestrator + UI 小队 Tab |
| CI | ✅ | `.github/workflows/ci.yml` |
| CLI `botmaestro` | ✅ | `packages/cli`：`serve` / `doctor` |
| Electron | ✅ | M3：`packages/desktop` spawn Harness + 单实例 + mac 菜单；`pnpm desktop:dev` / `desktop:pack` |

**本地验证**

```bash
export BOTMAESTRO_DATA_DIR=/tmp/botmaestro-dev
pnpm dev:web          # Harness :8799 + Vite :5173
open http://127.0.0.1:5173
```

## M1 进展（2026-11-22）

| 项 | 状态 |
|----|------|
| PermissionBroker + `POST /approvals` | ✅ |
| `POST /turns/:id/interrupt` | ✅ |
| Mock 审批（消息含「审批」） | ✅ |
| UI 审批卡片 + 停止 | ✅ |
| `GET /engines/status` | ✅ 三引擎 `probeAll()`（Cursor / Codex / CodeBuddy 均已注册） |
| Harness 托管 `ui/dist`（`serveUi`） | ✅ `pnpm serve:prod` |
| 真实 Codex CLI Driver | ⚠️ `CodexCliDriver` + `item.*` 映射 + fixture 单测；默认 mock，`BOTMAESTRO_CODEX_DRIVER=cli` |
| Cursor Agent Driver | ✅ `@botmaestro/driver-cursor`：`agent -p stream-json` + fixture；未安装 → `engine.unavailable` |
| CodeBuddy Driver | ✅ `@botmaestro/driver-codebuddy`：`-p stream-json` + fixture；未安装 → `engine.unavailable` |
| `GET/PATCH /settings` | ✅ `settings.json` + 返回 `approvalRules` |
| `allow_dir` 规则表 | ✅ `approval-rules.json` 路径前缀；命中自动放行 |
| Channel / Bot CRUD | ✅ + `GET .../roster`（preview / teams 占位 `[]`） |
| UI 侧栏 | ✅ 频道 Tab + 小队/Bot 列表 + 管理/新建入口（Harness 真相源） |
| UI 三栏轻量对齐 | ✅ 详情栏引擎状态、频道管理、Bot/小队创建、unavailable pill |
| Team CRUD | ✅ API + roster |
| 小队编排 | ✅ 队长 + 串行成员；成员失败跳过；`summarize` 队长汇总 turn |
| `DELETE /transcripts` | ✅ |
| UI 引擎 pill / 详情条 / 清空 | ✅ |
| 优雅关闭 F-SRV-03 | ✅ SIGINT/SIGTERM → cancel turns + drain NDJSON |
| 小队停止级联 | ✅ interrupt + `abortThread` 取消成员阶段 |
| 多轮 history | ✅ transcript → `TurnContext.history`；Codex CLI 拼 prompt |
| `botmaestro doctor` | ✅ 本机三引擎 probe + 数据目录 + Harness `/health` |
| OpenAPI 路由扩充 | ✅ 全量 path + Zod 对齐测试；`GET /openapi.json` |
| M1 门禁 | ✅ `m1-gate.test.ts`：10 轮 / interrupt / 重启载 transcript |
| SSE 重连去重 | ✅ `chat-items` + `finalizedTurnIds` |

**单端口试玩**：`pnpm serve:prod` → http://127.0.0.1:8799 · 审批测试：发送「请执行审批测试」。

## M3 桌面（Electron）

| 项 | 状态 |
|----|------|
| `packages/desktop` 主进程 + preload | ✅ F-DESK-01 spawn Harness → `waitForHealth` → `loadURL` |
| 单实例 | ✅ F-DESK-02 `requestSingleInstanceLock` |
| mac 菜单 | ✅ F-DESK-03 About / Edit / Quit |
| 本机打包 | ✅ `pnpm desktop:pack`（`pack:dir`）→ `packages/desktop/release/` |
| 钥匙串（safeStorage） | ✅ M3-Keychain：IPC + 密文 vault；会话 PATCH 不落盘 |
| Win 托盘 | ✅ F-DESK-04（`win32` 平台守卫；mac 不强制托盘） |

```bash
pnpm desktop:dev    # 构建 UI+Harness 后启动 Electron
pnpm desktop:pack   # electron-builder --dir（本机平台）
```

详见 `packages/desktop/README.md`。

## M2 门禁（PRD §10 / TECH §15）

可重复跑：`pnpm --filter @botmaestro/harness test -- test/m2-gate.test.ts`

| PRD §10 项 | 自动化 | 说明 |
|------------|--------|------|
| `GET /health` | ✅ | `m2-gate` |
| 多 Bot / 多 thread 不串线 | ✅ | `work:eng` vs `work:docs` |
| 同 Bot 双频道各 5 轮、历史不串线 | ✅ | `work:eng` / `personal:eng` |
| 研发小队端到端（队长 → 成员子 turn） | ✅ | mock 分派 + `team.orchestration.completed` |
| 队长 Bot Thread vs 小队 Thread 各 3 轮不串线 | ✅ | `work:eng` vs `team:work:squad-dev` |
| 三引擎各 ≥1 次成功 turn | ✅* | Codex 默认 mock；Cursor / CodeBuddy 默认用 `test/fixtures/engine-stub.mjs` 回放 `docs/engines/fixtures/*-success-sample.jsonl`。无 stub 且本机无 CLI 时该项跳过（不挡 CI） |
| 真机已登录 CLI 各 10 次 turn | 人工 | `BOTMAESTRO_M2_LIVE_ENGINES=1` 且去掉 stub bin 后本机手跑 / 长测 |
| 审批写文件 / shell 类工具 100% | 人工 | 与 `approval-flow` 互补；完整工具面人工清单 |
| 频道 cwd 变更后新 turn 用新目录 | 人工 | 核对 Harness 传参 |
| 安装后 10 分钟首个对话 | 人工 | 体验项 |
| 刷新恢复 transcript / SSE 重连不串 thread | ✅ M1 | `m1-gate` + UI `finalizedTurnIds` |
| （v1.x）多设备同步 | M5 | Foundation + Account + Sync ✅；Secure-Accept：暂停/删云端、双 dataDir、transcript 加密 ✅（`pnpm m5:gate`） |

\* CI 默认走 fixture stub，保证「Harness → Driver → turn.completed」通路可重复；真机登录成功流水仍为人工/可选 live。

## M4 收尾（文档 / a11y / 内测）

| 项 | 状态 | 说明 |
|----|------|------|
| 根 `README.md` | ✅ | 安装、`dev:web` / `serve:prod` / `desktop:dev` / `doctor`、端口与数据目录、10 分钟对话路径 |
| `docs/INTERNAL-TEST.md` | ✅ | 对齐 PRD §10；标清 `m1-gate` / `m2-gate` / `m4:internal` vs 人工；v1.x 同步项延期 |
| 包级 README 交叉链接 | ✅ | `packages/cli`、`packages/ui`、`packages/desktop` → 根 README，避免重复长文 |
| a11y / 连接态（M4-Polish） | ✅ | 焦点环、审批 Tab/Enter、断线横幅；`packages/ui` |
| 内测入口 `pnpm m4:internal` | ✅ | `scripts/m4-internal.mjs`：编排 typecheck + m1-gate + m2-gate，**不**复制门禁用例 |
| Playwright 全量 E2E | — | TECH §14 可选；本里程碑用 `m4:internal` + 人工清单作冒烟等价，不引入浏览器套件 |
| 引擎文档 | 链到既有 | 缺口与探测见 [engines/README.md](engines/README.md)，本里程碑不扩写 |
| 三引擎各 10 次真机 turn | 人工 | 非自动化强制；见 INTERNAL-TEST #2 |
| M5 同步指标 | ✅ G11 | Account + Sync + Secure-Accept：`pnpm m5:gate`；TLS/加密见 TECH §19.5；人工双 Harness 见 INTERNAL-TEST「M5 双设备」 |
