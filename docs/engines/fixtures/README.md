# Codex `exec --json` fixtures

| 文件 | 来源 |
|------|------|
| `codex-exec-failed-sample.jsonl` | 本机录制（无 `SUB2API_API_KEY` 时失败） |
| `codex-exec-success-sample.jsonl` | 按 [Codex 非交互文档](https://learn.chatgpt.com/docs/non-interactive-mode) 与 `codex-rs/exec` 事件形状整理；**登录可用后请用真机覆盖** |

真机录制（≥50 行、含工具调用为佳）：

```bash
codex exec --json "用一句话介绍 BotMaestro" \
  | tee docs/engines/fixtures/codex-exec-success-sample.jsonl
pnpm --filter @botmaestro/driver-codex test
```