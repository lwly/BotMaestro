/**
 * DeepSeek OpenAI 兼容 API 的纯函数解析层。
 *
 * 独立于网络 I/O，便于单测：SSE 事件切分、chunk → 增量文本、
 * HTTP 错误码 → RuntimeEvent 失败原因（中文）。
 */

/** 切分 SSE 缓冲：返回完整事件的 data 负载列表与残余（未收到空行结尾）片段。 */
export function extractSseDataEvents(
  buffer: string,
): { events: string[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: string[] = [];
  for (const part of parts) {
    const data = part
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    if (data.length > 0) events.push(data);
  }
  return { events, rest };
}

/** 从 chat/completions 流式 chunk 中提取 assistant 增量文本（忽略 reasoning_content）。 */
export function mapChunkToDeltas(payload: unknown): string[] {
  if (typeof payload !== "object" || payload === null) return [];
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return [];
  const delta = (choices[0] as { delta?: unknown }).delta;
  if (typeof delta !== "object" || delta === null) return [];
  const content = (delta as { content?: unknown }).content;
  return typeof content === "string" && content.length > 0 ? [content] : [];
}

export interface DeepSeekFailure {
  code: string;
  messageZh: string;
}

/** HTTP 状态码 + 响应体 → turn.failed 的 code 与中文提示。 */
export function mapDeepSeekHttpError(
  status: number,
  body: string,
): DeepSeekFailure {
  const apiMessage = extractApiErrorMessage(body);
  const suffix = apiMessage ? `：${apiMessage}` : "";
  switch (status) {
    case 401:
      return {
        code: "AUTH_REQUIRED",
        messageZh: `DeepSeek API Key 无效或未授权，请在设置中检查密钥${suffix}`,
      };
    case 402:
      return {
        code: "INSUFFICIENT_BALANCE",
        messageZh: `DeepSeek 账户余额不足，请充值后重试${suffix}`,
      };
    case 422:
      return {
        code: "VALIDATION",
        messageZh: `DeepSeek 请求参数被拒绝${suffix}`,
      };
    case 429:
      return {
        code: "RATE_LIMITED",
        messageZh: `DeepSeek 请求过于频繁，请稍后重试${suffix}`,
      };
    default:
      if (status >= 500) {
        return {
          code: "ENGINE_BUSY",
          messageZh: `DeepSeek 服务暂时不可用（HTTP ${status}），请稍后重试${suffix}`,
        };
      }
      return {
        code: `HTTP_${status}`,
        messageZh: `DeepSeek 请求失败（HTTP ${status}）${suffix}`,
      };
  }
}

/** 解析 DeepSeek 错误响应体中的 error.message（可能不是 JSON）。 */
export function extractApiErrorMessage(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } };
    const message = parsed?.error?.message;
    if (typeof message === "string" && message.trim()) {
      return message.trim();
    }
  } catch {
    // 非 JSON 响应体（网关 HTML 等）——忽略
  }
  return null;
}

/** GET /models 响应 → 模型 id 列表。 */
export function parseDeepSeekModels(payload: unknown): string[] {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((item) => (typeof item === "object" && item !== null
      ? (item as { id?: unknown }).id
      : undefined))
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/** 无 Key 时的统一提示。 */
export const DEEPSEEK_NO_KEY_ZH =
  "未配置 DeepSeek API Key。请在「设置 → 引擎密钥」填入，或设置环境变量 DEEPSEEK_API_KEY。";
