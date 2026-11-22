# CodeBuddy CLI（OQ-1）

**记录环境**：macOS · `codebuddy` · `2.171.0`（`codebuddy -V`）

## 探测

```bash
codebuddy -V
codebuddy --help
```

## 非交互 / 流式（Harness 首选）

```bash
codebuddy -p --output-format stream-json "用一句话介绍 BotMaestro"
```

| 标志 | 说明 |
|------|------|
| `-p, --print` | 打印后退出（管道友好） |
| `--output-format stream-json` | 实时流式 JSON |
| `--input-format text` | 默认文本输入 |
| `--permission-mode <mode>` | 默认权限模式（`default`、`plan` 等） |

仅文本输出：

```bash
codebuddy -p "hello"
```

## 登录 / 权限

交互会话默认会提示权限；自动化需明确 `--permission-mode` 或 `-y, --dangerously-skip-permissions`（**Harness 生产路径不应默认 bypass**）。

## stdout 样例

*待录制 `stream-json` ≥50 行。* 目标：`docs/engines/fixtures/codebuddy-stream.jsonl`

期望映射与 Codex 类似：`message.delta`、`tool.invoked`、`approval.required`。