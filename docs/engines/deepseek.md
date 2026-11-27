# DeepSeek API（OQ-1）

**接入方式**：DeepSeek 无官方 agent CLI，Harness 通过其 **OpenAI 兼容 HTTP API** 直连（SSE 流式）。

| 探测 | 非交互 turn | 流式输出 | Driver 包 |
|------|-------------|---------|-----------|
| `DEEPSEEK_API_KEY` 存在 + `GET /models` | `POST /chat/completions`（`stream: true`） | SSE `data:` 事件 | `@botmaestro/driver-deepseek` |

## 鉴权（与 Cursor 同模式，F-SET-05）

- 环境变量 `DEEPSEEK_API_KEY`；桌面端钥匙串（safeStorage 加密落盘）或设置页会话内注入，**不写入 settings.json**。
- `BOTMAESTRO_DEEPSEEK_BASE_URL` 可覆盖端点（默认 `https://api.deepseek.com`），便于接入兼容代理。
- 未配置 Key：`probe().installed === false` + 中文提示；`startTurn` → `engine.unavailable` + `turn.failed`。

## 请求形状

```json
{
  "model": "deepseek-chat",
  "stream": true,
  "messages": [
    { "role": "system", "content": "<bot.prompt + project.sharedPrompt + session.extraPrompt>" },
    { "role": "user", "content": "<userMessage>" }
  ]
}
```

- `model` 来自 Bot 配置（`TurnContext.model`，新增透传）；缺省 `deepseek-chat`。
- `history` 以独立 message 追加（`user` / `assistant`）。
- 图片：Chat API 不支持视觉输入；沿用 Harness 落盘 + 提示词说明模式。

## SSE → RuntimeEvent（`parse-sse.ts`）

| 来源 | 条件 | RuntimeEvent |
|------|------|--------------|
| `data: {…}` | `choices[0].delta.content` 非空 | `message.delta`（`reasoning_content` 忽略） |
| `data: [DONE]` | — | `turn.completed` |
| HTTP 401 | Key 无效 | `turn.failed` `AUTH_REQUIRED` |
| HTTP 402 | 余额不足 | `turn.failed` `INSUFFICIENT_BALANCE` |
| HTTP 429 | 限流 | `turn.failed` `RATE_LIMITED` |
| HTTP 5xx | 服务不可用 | `turn.failed` `ENGINE_BUSY` |
| 连接失败 / 无 Key | — | `engine.unavailable` + `turn.failed` `ENGINE_UNAVAILABLE` |
| 流提前结束 | 未收到 `[DONE]` | `turn.failed` `STREAM_INCOMPLETE` |
| 用户中断 | `interrupt()` | `turn.failed` `INTERRUPTED`（AbortController） |

## 能力边界

- 无本地文件 / 命令执行能力 → 不产生 `tool.invoked`、`approval.required`（`respondApproval` 为空实现）。
- `listModels`：`GET /models`；未配置 Key 或请求失败 → `supported: false`，UI 退回手动输入。
