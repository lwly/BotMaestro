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
| Electron | ❌ | M3 |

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
| UI 侧栏 | ✅ 频道 Tab + Bot 列表（Harness 真相源） |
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