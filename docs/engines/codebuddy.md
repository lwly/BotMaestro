# CodeBuddy CLI（OQ-1）

**记录环境**：macOS · `codebuddy` · `2.171.0`（`codebuddy -V`）· 需 Node ≥ 18.20.8

## 探测

```bash
codebuddy -V
codebuddy --help
```

Harness `CodeBuddyCliDriver.probe()`：运行 `codebuddy -V`（`BOTMAESTRO_CODEBUDDY_BIN` 可覆盖）。未找到 → `installed: false` + 中文 `detail`。

## 非交互 / 流式（Harness 首选）

```bash
codebuddy -p --output-format stream-json --permission-mode default "用一句话介绍 BotMaestro"
```

| 标志 | 说明 |
|------|------|
| `-p, --print` | 打印后退出（管道友好） |
| `--output-format stream-json` | 实时流式 JSONL |
| `--input-format text` | 默认文本输入 |
| `--permission-mode <mode>` | 默认权限模式（`default`、`plan` 等） |

仅文本输出：

```bash
codebuddy -p "hello"
```

## 登录 / 权限

交互会话默认会提示权限；自动化可设 `--permission-mode` 或 `-y, --dangerously-skip-permissions`（**Harness 生产路径不应默认 bypass**；当前 Driver 使用 `--permission-mode default`）。

## stdout 样例

| Fixture | 说明 |
|---------|------|
| `fixtures/codebuddy-stream-success-sample.jsonl` | 官方 headless / SDK 形状整理；真机登录后可 `tee` 覆盖 |
| `fixtures/codebuddy-stream-failed-sample.jsonl` | 执行失败 / 未登录形状 |

期望映射：`message.delta`、`tool.invoked`、`turn.completed` / `turn.failed`。

### JSONL → RuntimeEvent（`parse-jsonl.ts`）

| CodeBuddy 行 `type` | 条件 | RuntimeEvent |
|---------------------|------|--------------|
| `system` / `user` | — | 忽略 |
| `assistant` | `content[].type=text` | `message.delta` |
| `assistant` | `content[].type=tool_use` | `tool.invoked` |
| `result` | `subtype=success` | `turn.completed` |
| `result` | `is_error` / 非 success subtype | `turn.failed` |
| 未知 `type` | — | 跳过 |

PATH 未安装时 `startTurn` 发 `engine.unavailable`（中文 reason）+ `turn.failed`。
