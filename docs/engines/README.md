# 引擎接入探测（OQ-1）

本机记录的 **最小可执行命令** 与 Harness Driver 参数。实装以各引擎 `--help` / 厂商更新为准。

| 引擎 | 探测 | 非交互 turn | 流式输出 | Driver 包 |
|------|------|-------------|---------|-----------|
| Codex | `codex --version`、`codex doctor` | `codex exec --json "<prompt>"` | `--json` → stdout JSONL | `@botmaestro/driver-codex` |
| Cursor Agent | `agent --version`（兼容 `cursor agent --help`） | `agent -p --output-format stream-json --stream-partial-output "<prompt>"` | `stream-json` | `@botmaestro/driver-cursor` |
| CodeBuddy | `codebuddy -V` | `codebuddy -p --output-format stream-json --permission-mode default "<prompt>"` | `stream-json` | `@botmaestro/driver-codebuddy` |
| dsh | `dsh -V` | `dsh headless --json -`（任务文本走 stdin） | stdout NDJSON | `@botmaestro/driver-deepseek` |
| Devin | `devin --version`、`devin auth status` | `devin --process-model in-process --respect-workspace-trust false --permission-mode smart --print -- "<prompt>"` | 最终回答纯文本 | `@botmaestro/driver-devin` |
| Claude Code | `claude --version` | `claude -p --output-format stream-json --verbose --permission-mode default "<prompt>"` | `stream-json`（NDJSON，`result` 行收尾） | `@botmaestro/driver-claude` |
| OpenCode | `opencode --version` | `opencode run "<prompt>" --format json` | `--format json`（NDJSON 事件流，无完成事件、进程退出即结束） | `@botmaestro/driver-opencode` |
| Kiro | `kiro-cli --version`、`kiro-cli whoami` | `kiro-cli chat --v3 --no-interactive --output-format stream-json "<prompt>"` | `stream-json`（ACP 事件流：runStarted / sessionUpdate / runFinished / runError） | `@botmaestro/driver-kiro` |
| GitHub Copilot | `copilot --version` | `copilot -p --output-format json "<prompt>"` | `json` → stdout JSONL（assistant.message_delta / tool.execution_* / 终态 result） | `@botmaestro/driver-copilot` |
| Qoder | `qoder --version`、`qoder status -o json` | `qoder -p --output-format stream-json "<prompt>"` | `stream-json`（NDJSON，`result` 行收尾） | `@botmaestro/driver-qoder` |
| Qoder CN | `qodercn --version`、`qodercn status -o json` | `qodercn -p --output-format stream-json "<prompt>"` | `stream-json`（同 Qoder） | `@botmaestro/driver-qodercn` |
| Grok Build | `grok --version` | `grok -p --output-format streaming-json "<prompt>"` | `streaming-json`（NDJSON text/thought/tool 事件；schema 未公开，进程退出即完成） | `@botmaestro/driver-grok` |
| Gemini CLI | `gemini --version` | `gemini -p --output-format stream-json --approval-mode default "<prompt>"` | `stream-json`（NDJSON：init / message / tool_use / tool_result / error，`result` 收尾） | `@botmaestro/driver-gemini` |

登录 / 鉴权：

- **Codex**：`codex doctor` 报告 auth；`codex login` 管理凭证。
- **Cursor**：`CURSOR_API_KEY` 或 `agent login`；`agent status` 本机可能挂起，probe 暂不推断 `loggedIn`。
- **CodeBuddy**：非交互需 `-p`；权限由 `--permission-mode` 等控制（不默认 `-y`）。
- **dsh**：只拉起本机 CLI。登录和模型由 dsh 自己管，这里不接大模型 API，也不保存 Key。
- **Devin**：`devin auth login` 管理凭证；模型列表走 `devin models list --format json`。print 模式无 stream-json，回合结束后提交最终回答。
- **Claude Code**：`claude /login`（交互式）管理凭证；无非交互登录状态命令，probe 的 loggedIn 为「未知」。print 模式 stream-json 必须带 `--verbose`；无模型列表命令，UI 退回手动输入模型。`BOTMAESTRO_CLAUDE_BIN` 可指定可执行文件，`BOTMAESTRO_CLAUDE_PERMISSION_MODE`（default/acceptEdits/plan/bypassPermissions）可覆盖权限模式。
- **OpenCode**：默认走 OpenCode zen 免登录网关，也可 `opencode auth login` 配置自选 provider；模型列表走 `opencode models`。非交互下权限请求被 CLI 自动拒绝（可用 extraArgs 传 `--dangerously-skip-permissions`）。`BOTMAESTRO_OPENCODE_BIN` 可指定可执行文件。
- **Kiro**：`kiro-cli login`（交互式）或 `KIRO_API_KEY`（Pro+ 套餐 API key）管理凭证；模型列表走 `kiro-cli chat --list-models --format json`（需登录）。V3 stream-json 为 ACP 事件流，无增量时以 runFinished 的 finalText 收尾。非交互下需审批的工具调用被 CLI 自动拒绝；`BOTMAESTRO_KIRO_TRUST_TOOLS`（`all` 或逗号清单）映射 `--trust-all-tools` / `--trust-tools`。`BOTMAESTRO_KIRO_BIN` 可指定可执行文件。
- **GitHub Copilot**：`copilot login`（交互式）或 `COPILOT_GITHUB_TOKEN` 管理凭证；无非交互登录状态命令，probe 的 loggedIn 为「未知」。无模型列表命令，UI 退回手动输入。无规则时全部工具请求被拒绝；`BOTMAESTRO_COPILOT_ALLOW_TOOLS`（`all` 或逗号清单）映射 `--allow-all-tools` / `--allow-tool`。`BOTMAESTRO_COPILOT_BIN` 可指定可执行文件。
- **Qoder**：`QODER_PERSONAL_ACCESS_TOKEN` / `QODER_SERVICE_ACCOUNT_KEY`（互斥）或 `qoder /login`（交互式）管理凭证；登录状态走 `qoder status -o json`。模型列表走 `qoder --list-models`。权限由 `--permission-mode`（default/plan/auto/accept_edits/dont_ask/bypass_permissions）控制，`BOTMAESTRO_QODER_PERMISSION_MODE` 可覆盖。`BOTMAESTRO_QODER_BIN` 可指定可执行文件。
- **Qoder CN**：国内版独立二进制与独立账号（npm `@qodercn-ai/qodercn`，配置目录 `~/.qoder-cn`），与海外版互不相通。flag 面与 Qoder 相同；`QODERCN_PERSONAL_ACCESS_TOKEN` / `QODERCN_SERVICE_ACCOUNT_KEY`、`BOTMAESTRO_QODERCN_BIN`、`BOTMAESTRO_QODERCN_PERMISSION_MODE` 同名映射。
- **Grok Build**：`grok login`（浏览器 OAuth，凭证 7 天过期）或 `XAI_API_KEY` 管理凭证；probe 在设置 XAI_API_KEY 时报告已登录，否则「未知」。模型列表走 `grok models`。streaming-json 逐行 schema 未公开，解析器按 text/thought/tool 事件宽容解析，完成以进程退出为准。`BOTMAESTRO_GROK_ALLOW_RULES`（`all`/`yolo` 或逗号规则清单）映射 `--always-approve` / `--allow=`。`BOTMAESTRO_GROK_BIN` 可指定可执行文件。
- **Gemini CLI**：交互式 Google OAuth 或 `GEMINI_API_KEY` 管理凭证；probe 只在设置 GEMINI_API_KEY 时报告已登录，否则「未知」。模型列表走 `gemini --list-models`（v0.67+）。权限由 `--approval-mode`（default/auto_edit/yolo/plan）控制，`BOTMAESTRO_GEMINI_APPROVAL_MODE` 可覆盖。`BOTMAESTRO_GEMINI_BIN` 可指定可执行文件。

各引擎详见同目录 `codex.md`、`cursor.md`、`codebuddy.md`、`deepseek.md`；fixture 见 `fixtures/`。

Bot 勾选的技能，加上输入框这一轮引入的技能，对所有引擎都写进提示词。MCP 同样合并后只传给会自己调工具的 CLI，不改用户全局配置：

| 引擎 | 本次 MCP |
|------|----------|
| Cursor | 写到数据目录 `runtime/mcp-overlay/.cursor/mcp.json`，参数 `--add-dir` + `--approve-mcps` |
| Codex | `exec -c mcp_servers.<id>....`，不调用 `codex mcp add` |
| CodeBuddy | `--mcp-config` 指向临时 JSON，不用 `--strict-mcp-config` |
| dsh | 不传 MCP |
| Devin | 不传 BotMaestro MCP（Devin 仍可读项目/用户自己的 `.devin/mcp_config*`） |
| Claude Code | `--mcp-config` 指向 overlay 目录 `claude/mcp.json`（stdio/http 均支持）；用户自己的 `~/.claude.json` MCP 仍照常加载 |
| OpenCode | 不传 BotMaestro MCP（OpenCode 的 MCP 只能写进用户自己的 opencode.json，没有单次覆盖参数） |
| Kiro | 不传 BotMaestro MCP（Kiro 的 MCP 只能写进全局/工作区 mcp.json，经 `kiro-cli mcp add` 管理，没有单次覆盖参数） |
| GitHub Copilot | `--additional-mcp-config` 指向 overlay 目录 `copilot/mcp.json`（`@<file>` 引用），不改用户全局配置 |
| Qoder | `--mcp-config` 指向 overlay 目录 `qoder/mcp.json`；不用 `--strict-mcp-config`，用户自己的 MCP 仍生效 |
| Qoder CN | `--mcp-config` 指向 overlay 目录 `qodercn/mcp.json`（同 Qoder） |
| Grok Build | 不传 BotMaestro MCP（Grok 的 MCP 只能写进 config.toml，经 `grok mcp add` 管理，没有单次覆盖参数） |
| Gemini CLI | 不传 BotMaestro MCP（Gemini 的 MCP 只能写进 settings.json，经 `gemini mcp add` 管理，没有单次覆盖参数） |
