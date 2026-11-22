# 引擎 stdout fixtures

| 文件 | 来源 |
|------|------|
| `codex-exec-failed-sample.jsonl` | 本机录制（无 `SUB2API_API_KEY` 时失败） |
| `codex-exec-success-sample.jsonl` | 按 Codex 非交互文档与 `codex-rs/exec` 事件形状整理；**登录可用后请用真机覆盖** |
| `cursor-agent-success-sample.jsonl` | 按 Cursor headless `stream-json` 文档形状整理 |
| `cursor-agent-failed-sample.jsonl` | 鉴权失败形状 |
| `codebuddy-stream-success-sample.jsonl` | 按 CodeBuddy headless / SDK 文档形状整理 |
| `codebuddy-stream-failed-sample.jsonl` | 执行失败 / 未登录形状 |

真机录制（≥50 行、含工具调用为佳）：

```bash
# Codex
codex exec --json "用一句话介绍 BotMaestro" \
  | tee docs/engines/fixtures/codex-exec-success-sample.jsonl
pnpm --filter @botmaestro/driver-codex test

# Cursor Agent
agent -p --output-format stream-json --stream-partial-output "用一句话介绍 BotMaestro" \
  | tee docs/engines/fixtures/cursor-agent-success-sample.jsonl
pnpm --filter @botmaestro/driver-cursor test

# CodeBuddy
codebuddy -p --output-format stream-json --permission-mode default "用一句话介绍 BotMaestro" \
  | tee docs/engines/fixtures/codebuddy-stream-success-sample.jsonl
pnpm --filter @botmaestro/driver-codebuddy test
```
