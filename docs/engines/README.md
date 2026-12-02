# 引擎接入探测（OQ-1）

本机记录的 **最小可执行命令** 与 Harness Driver 参数。实装以各引擎 `--help` / 厂商更新为准。

| 引擎 | 探测 | 非交互 turn | 流式输出 | Driver 包 |
|------|------|-------------|---------|-----------|
| Codex | `codex --version`、`codex doctor` | `codex exec --json "<prompt>"` | `--json` → stdout JSONL | `@botmaestro/driver-codex` |
| Cursor Agent | `agent --version`（兼容 `cursor agent --help`） | `agent -p --output-format stream-json --stream-partial-output "<prompt>"` | `stream-json` | `@botmaestro/driver-cursor` |
| CodeBuddy | `codebuddy -V` | `codebuddy -p --output-format stream-json --permission-mode default "<prompt>"` | `stream-json` | `@botmaestro/driver-codebuddy` |
| DeepSeek | `DEEPSEEK_API_KEY` + `GET /models` | `POST /chat/completions`（`stream: true`） | SSE `data:` 事件 | `@botmaestro/driver-deepseek` |

登录 / 鉴权：

- **Codex**：`codex doctor` 报告 auth；`codex login` 管理凭证。
- **Cursor**：`CURSOR_API_KEY` 或 `agent login`；`agent status` 本机可能挂起，probe 暂不推断 `loggedIn`。
- **CodeBuddy**：非交互需 `-p`；权限由 `--permission-mode` 等控制（不默认 `-y`）。
- **DeepSeek**：无官方 agent CLI，直连 OpenAI 兼容 HTTP API；Key 经设置页/钥匙串/环境变量注入（同 Cursor 模式）。

各引擎详见同目录 `codex.md`、`cursor.md`、`codebuddy.md`；fixture 见 `fixtures/`。

Bot 勾选的技能，加上输入框这一轮引入的技能，对四个引擎都写进提示词。MCP 同样合并后只传给会自己调工具的 CLI，不改用户全局配置：

| 引擎 | 本次 MCP |
|------|----------|
| Cursor | 写到数据目录 `runtime/mcp-overlay/.cursor/mcp.json`，参数 `--add-dir` + `--approve-mcps` |
| Codex | `exec -c mcp_servers.<id>....`，不调用 `codex mcp add` |
| CodeBuddy | `--mcp-config` 指向临时 JSON，不用 `--strict-mcp-config` |
| DeepSeek | 不传 MCP |
