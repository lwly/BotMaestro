# Codex CLI（OQ-1）

**记录环境**：macOS · `codex-cli 0.162.0-alpha.17.2` · `/Users/lwl/.local/bin/codex`

## 探测

```bash
codex --version
# codex-cli 0.162.0-alpha.17.2

codex doctor
# 含 auth、config、threads 等诊断（非交互）
```

## 非交互 turn（Harness 首选）

```bash
codex exec --json "用一句话介绍 BotMaestro"
```

| 标志 | 说明 |
|------|------|
| `--json` | 事件以 **JSONL** 打印到 stdout（Driver 解析入口） |
| `-c key=value` | 覆盖 `~/.codex/config.toml` |
| `-o, --output-last-message FILE` | 仅落盘最终消息（调试用） |

子命令：`codex exec resume`、`fork`、`review` 等见 `codex exec --help`。

## 登录

```bash
codex login
codex logout
```

Harness `CodexCliDriver.probe()`：运行 `codex doctor`，`✗ auth` / `auth env var is missing` → `loggedIn: false`，`✓ auth` → `true`。

本机 `codex doctor` 样例（摘录）：

```text
✗ auth  active model provider auth env var is missing ...
```

## stdout 样例

| Fixture | 说明 |
|---------|------|
| `fixtures/codex-exec-failed-sample.jsonl` | 本机录制（鉴权缺失失败） |
| `fixtures/codex-exec-success-sample.jsonl` | 官方 JSONL 形状 + Driver 单测消费；登录后 `tee` 覆盖见 `fixtures/README.md` |

Harness 默认 `BOTMAESTRO_CODEX_DRIVER=mock`；真 CLI：`export BOTMAESTRO_CODEX_DRIVER=cli`。

### JSONL → RuntimeEvent（`parse-jsonl.ts`）

| Codex 行 `type` | 条件 | RuntimeEvent |
|-----------------|------|--------------|
| `thread.started` | — | （忽略，resume 预留 `thread_id`） |
| `turn.started` | — | `turn.started`（CLI Driver 会再发一条带 `botId` 的） |
| `item.started` | `command_execution` / `mcp_tool_call` | `tool.invoked` |
| `item.updated` | — | 忽略 |
| `item.completed` | `agent_message` / `assistant_message` | `message.delta`（`text`） |
| `item.completed` | `reasoning` | 忽略（减噪） |
| `item.completed` | `command_execution` | `tool.invoked` + 可选 `message.delta`（`aggregated_output`） |
| `item.completed` | `file_change` | `tool.invoked`（`FileChange`） |
| `item.completed` | `mcp_tool_call` | `tool.invoked`（`server/tool`） |
| `item.completed` | `error` | `message.delta` |
| `message.delta` | mock fixture 遗留 | `message.delta` |
| `error` | — | `turn.failed` |
| `turn.failed` | — | `turn.failed` |
| `turn.completed` | — | `turn.completed` |
| 未知 `type` | — | 跳过（测试里统计 `unhandledTypes`） |

**审批**：`codex exec` 非交互流当前**不产生** `approval.required`；M1 审批闭环用 Mock Driver + `PermissionBroker`。若未来 Codex 在行流里暴露 sandbox/confirm，再补映射。