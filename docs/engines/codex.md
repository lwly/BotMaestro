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

本机 `codex doctor` 样例（摘录）：

```text
✗ auth  active model provider auth env var is missing ...
```

## stdout 样例（占位）

M0 尚未录制真实 `exec --json` 流水；`packages/drivers/codex/fixtures/demo-turn.jsonl` 为 **Harness mock** 用简化行。S2 接入真实 Driver 时应替换为 ≥50 行录制文件 `docs/engines/fixtures/codex-exec.jsonl`。

期望映射（草案）：

| Codex JSONL `type`（示意） | RuntimeEvent |
|---------------------------|--------------|
| 文本增量 | `message.delta` |
| 工具调用 | `tool.invoked` |
| 需确认 | `approval.required` |
| 结束 | `turn.completed` |