# dsh（DeepSeek Harness）

只拉起本机 `dsh`。不调用 DeepSeek HTTP API，不保存 API Key。

| 探测 | 非交互 turn | 流式输出 | Driver 包 |
|------|-------------|---------|-----------|
| `dsh -V` | `dsh headless --json -`（任务文本走 stdin） | stdout NDJSON | `@botmaestro/driver-deepseek` |

- 可执行文件默认 `dsh`，可用 `BOTMAESTRO_DEEPSEEK_DSH_BIN` 覆盖。
- 登录和默认模型由 dsh 自己的配置管。`probe().loggedIn` 为 `null`。
- `listModels` 不支持：dsh 没有模型列表子命令。
- 这一轮不注入 MCP。技能正文写进提示词。
