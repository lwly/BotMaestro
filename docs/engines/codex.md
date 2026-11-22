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

## stdout 样例（占位）

M1 已录制失败样例：`docs/engines/fixtures/codex-exec-failed-sample.jsonl`。Harness 默认 `BOTMAESTRO_CODEX_DRIVER=mock`；真 CLI 设 `BOTMAESTRO_CODEX_DRIVER=cli`。

期望映射（草案）：

| Codex JSONL `type`（示意） | RuntimeEvent |
|---------------------------|--------------|
| 文本增量 | `message.delta` |
| 工具调用 | `tool.invoked` |
| 需确认 | `approval.required` |
| 结束 | `turn.completed` |