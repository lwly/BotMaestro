# Cursor Agent CLI（OQ-1）

**记录环境**：macOS · `agent` / `cursor` 位于 `~/.local/bin` · `agent --version` → `2026.11.11-b912975`

## 探测

```bash
# 推荐：直接探测 Cursor Agent CLI
agent --version
# 2026.11.11-b912975

# 文档兼容：shim 子命令
cursor agent --help
```

```bash
cursor --version
# 在无 Cursor IDE 安装时可能报错并提示使用 cursor agent / agent
```

Harness `CursorCliDriver.probe()`：运行 `agent --version`（可用 `BOTMAESTRO_CURSOR_BIN` 覆盖）。未找到可执行文件 → `installed: false`，中文 `detail`。`agent status` / `whoami` 在本机可能挂起，故 `loggedIn` 暂为 `null`。

## 非交互 turn（Harness 首选）

```bash
agent -p --output-format stream-json --stream-partial-output "用一句话介绍 BotMaestro"
```

| 标志 | 说明 |
|------|------|
| `-p, --print` | 非交互打印后退出 |
| `--output-format stream-json` | stdout JSONL |
| `--stream-partial-output` | assistant 文本按 delta 流式输出 |
| `--force` / `--yolo` | 跳过审批（**Harness 生产路径不默认开启**） |

也可通过 `cursor agent ...` 进入同一 CLI（以本机 shim 为准）。

## stdout 样例

| Fixture | 说明 |
|---------|------|
| `fixtures/cursor-agent-success-sample.jsonl` | 官方 headless 形状整理；登录后可用真机 `tee` 覆盖 |
| `fixtures/cursor-agent-failed-sample.jsonl` | 鉴权失败形状 |

### JSONL → RuntimeEvent（`parse-jsonl.ts`）

| Cursor 行 `type` | 条件 | RuntimeEvent |
|------------------|------|--------------|
| `system` | — | 忽略 |
| `assistant` | `message.content[].text` | `message.delta` |
| `tool_call` | `subtype=started` | `tool.invoked` |
| `tool_call` | `subtype=completed` | 忽略 |
| `result` | 成功 | `turn.completed` |
| `result` | `is_error` / `error` | `turn.failed` |
| 未知 `type` | — | 跳过（测试统计 `unhandledTypes`） |

PATH 未安装时 `startTurn` 发 `engine.unavailable`（中文 reason）+ `turn.failed`。
