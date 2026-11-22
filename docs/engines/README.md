# 三引擎 CLI 探测（OQ-1）

M0 在本机记录的 **最小可执行命令** 与 Harness 拟用参数。Driver 实装前请以 `codex --help` / 厂商更新为准。

| 引擎 | 探测 | 非交互 turn（草案） | 流式输出 |
|------|------|---------------------|----------|
| Codex | `codex --version`、`codex doctor` | `codex exec --json "<prompt>"` | `--json` → stdout JSONL |
| Cursor Agent | `cursor agent --help` | `cursor agent "<prompt>"`（待 ACP/JSONL 固化） | 待录制 fixture |
| CodeBuddy | `codebuddy -V` | `codebuddy -p --output-format stream-json "<prompt>"` | `stream-json` |

登录 / 鉴权：

- **Codex**：`codex doctor` 报告 auth；`codex login` 管理凭证。
- **Cursor**：`cursor --version` 在无 IDE 安装时会提示使用 `cursor agent`；Agent 鉴权方式待录。
- **CodeBuddy**：非交互需 `-p`；权限由 `--permission-mode` 等控制。

各引擎详见同目录 `codex.md`、`cursor.md`、`codebuddy.md`。