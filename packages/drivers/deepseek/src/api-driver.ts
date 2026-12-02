import { randomUUID } from "node:crypto";
import type { EngineDriver, TurnContext, TurnHandle } from "@botmaestro/driver-core";
import type {
  ApprovalDecision,
  ModelCatalog,
  ProbeResult,
  RuntimeEvent,
} from "@botmaestro/protocol";
import {
  DEEPSEEK_NO_KEY_ZH,
  extractSseDataEvents,
  mapChunkToDeltas,
  mapDeepSeekHttpError,
  parseDeepSeekModels,
} from "./parse-sse.js";

export interface DeepSeekApiOptions {
  apiKey?: string;
  baseUrl?: string;
  /** 默认模型（ctx.model 优先）。 */
  model?: string;
}

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-chat";
const PROBE_TIMEOUT_MS = 10_000;

/**
 * DeepSeek API Driver：直连 OpenAI 兼容的 /chat/completions（SSE 流式）。
 * DeepSeek 无官方 agent CLI，故不走子进程；鉴权用 Bearer API Key
 * （settings 会话注入 / 桌面钥匙串 → DEEPSEEK_API_KEY）。
 */
export class DeepSeekApiDriver implements EngineDriver {
  readonly engine = "deepseek" as const;

  constructor(private readonly opts: DeepSeekApiOptions = {}) {}

  async probe(): Promise<ProbeResult> {
    const key = this.apiKey();
    if (!key) {
      return {
        engine: "deepseek",
        installed: false,
        version: null,
        loggedIn: null,
        detail: DEEPSEEK_NO_KEY_ZH,
      };
    }
    try {
      const res = await fetch(`${this.baseUrl()}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (res.status === 401) {
        return {
          engine: "deepseek",
          installed: true,
          version: null,
          loggedIn: false,
          detail: "DeepSeek API Key 校验失败（401），请检查密钥",
        };
      }
      if (!res.ok) {
        return {
          engine: "deepseek",
          installed: true,
          version: null,
          loggedIn: null,
          detail: `DeepSeek API 探测异常（HTTP ${res.status}）`,
        };
      }
      return {
        engine: "deepseek",
        installed: true,
        version: null,
        loggedIn: true,
        detail: "DeepSeekApiDriver",
      };
    } catch (err) {
      return {
        engine: "deepseek",
        installed: true,
        version: null,
        loggedIn: null,
        detail: `无法访问 DeepSeek API：${errMessage(err)}`,
      };
    }
  }

  async listModels(): Promise<ModelCatalog> {
    const key = this.apiKey();
    if (!key) {
      return {
        engine: "deepseek",
        supported: false,
        models: null,
        detail: DEEPSEEK_NO_KEY_ZH,
      };
    }
    try {
      const res = await fetch(`${this.baseUrl()}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (!res.ok) {
        return {
          engine: "deepseek",
          supported: false,
          models: null,
          detail: `获取 DeepSeek 模型列表失败（HTTP ${res.status}）`,
        };
      }
      const models = parseDeepSeekModels(await res.json());
      return {
        engine: "deepseek",
        supported: models.length > 0,
        models: models.length > 0 ? models : null,
        detail:
          models.length > 0
            ? "来自 DeepSeek GET /models"
            : "DeepSeek /models 返回为空",
      };
    } catch (err) {
      return {
        engine: "deepseek",
        supported: false,
        models: null,
        detail: `获取 DeepSeek 模型列表失败：${errMessage(err)}`,
      };
    }
  }

  async startTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
  ): Promise<TurnHandle> {
    const turnId = randomUUID();
    let cancelled = false;
    const controller = new AbortController();

    sink({
      v: 1,
      type: "turn.started",
      threadId: ctx.threadId,
      turnId,
      botId: ctx.botId,
      teamId: ctx.teamId,
      role: ctx.role,
    });

    const key = this.apiKey();
    if (!key) {
      sink({
        v: 1,
        type: "engine.unavailable",
        engine: "deepseek",
        reason: DEEPSEEK_NO_KEY_ZH,
        threadId: ctx.threadId,
        turnId,
      });
      sink({
        v: 1,
        type: "turn.failed",
        threadId: ctx.threadId,
        turnId,
        code: "ENGINE_UNAVAILABLE",
        messageZh: DEEPSEEK_NO_KEY_ZH,
      });
      return noopHandle(turnId);
    }

    void this.streamTurn(ctx, sink, turnId, key, controller, () => cancelled);

    return {
      turnId,
      interrupt: async () => {
        cancelled = true;
        controller.abort();
        sink({
          v: 1,
          type: "turn.failed",
          threadId: ctx.threadId,
          turnId,
          code: "INTERRUPTED",
          messageZh: "用户已停止生成",
        });
      },
    };
  }

  async interrupt(_turnId: string): Promise<void> {}

  async respondApproval(
    _approvalId: string,
    _decision: ApprovalDecision,
  ): Promise<void> {}

  // ── 内部：流式请求 ─────────────────────────────────────────────────

  private async streamTurn(
    ctx: TurnContext,
    sink: (ev: RuntimeEvent) => void,
    turnId: string,
    key: string,
    controller: AbortController,
    isCancelled: () => boolean,
  ): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl()}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(
          deepseekChatBody(ctx, ctx.model ?? this.opts.model ?? DEFAULT_MODEL),
        ),
        signal: controller.signal,
      });
    } catch (err) {
      if (isCancelled()) return;
      emitUnavailable(sink, ctx, turnId, err);
      return;
    }

    if (!res.ok || !res.body) {
      if (isCancelled()) return;
      const body = await safeText(res);
      const failure = mapDeepSeekHttpError(res.status, body);
      sink({
        v: 1,
        type: "turn.failed",
        threadId: ctx.threadId,
        turnId,
        code: failure.code,
        messageZh: failure.messageZh,
      });
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawTerminal = false;

    const pump = async (): Promise<void> => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, rest } = extractSseDataEvents(buffer);
        buffer = rest;
        for (const event of events) {
          if (event === "[DONE]") {
            sawTerminal = true;
            continue;
          }
          let payload: unknown;
          try {
            payload = JSON.parse(event);
          } catch {
            continue;
          }
          for (const delta of mapChunkToDeltas(payload)) {
            if (isCancelled()) return;
            sink({
              v: 1,
              type: "message.delta",
              threadId: ctx.threadId,
              turnId,
              delta,
            });
          }
        }
        if (sawTerminal) break;
      }
    };

    try {
      await pump();
    } catch (err) {
      if (isCancelled()) return;
      sink({
        v: 1,
        type: "turn.failed",
        threadId: ctx.threadId,
        turnId,
        code: "STREAM_ABORTED",
        messageZh: `DeepSeek 流式响应中断：${errMessage(err)}`,
      });
      return;
    }

    if (isCancelled()) return;
    if (!sawTerminal) {
      sink({
        v: 1,
        type: "turn.failed",
        threadId: ctx.threadId,
        turnId,
        code: "STREAM_INCOMPLETE",
        messageZh: "DeepSeek 流式响应在完成前结束，请重试",
      });
      return;
    }
    sink({
      v: 1,
      type: "turn.completed",
      threadId: ctx.threadId,
      turnId,
    });
  }

  // ── 配置 ───────────────────────────────────────────────────────────

  private apiKey(): string | null {
    const key =
      this.opts.apiKey ?? process.env.DEEPSEEK_API_KEY ?? "";
    const trimmed = key.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private baseUrl(): string {
    const raw =
      this.opts.baseUrl ??
      process.env.BOTMAESTRO_DEEPSEEK_BASE_URL ??
      DEFAULT_BASE_URL;
    return raw.replace(/\/+$/, "");
  }
}

// ── 辅助 ─────────────────────────────────────────────────────────────

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** 请求体只有模型对话。mcpServers 留在 TurnContext 上，不会发给 API。 */
export function deepseekChatBody(ctx: TurnContext, model: string): {
  model: string;
  stream: true;
  messages: ChatMessage[];
} {
  return {
    model,
    stream: true,
    messages: buildMessages(ctx),
  };
}

function buildMessages(ctx: TurnContext): ChatMessage[] {
  const messages: ChatMessage[] = [];
  if (ctx.system) messages.push({ role: "system", content: ctx.system });
  for (const h of ctx.history ?? []) {
    messages.push({ role: h.role, content: h.content });
  }
  messages.push({
    role: "user",
    content: withImageNote(ctx.userMessage, ctx.imagePaths),
  });
  return messages;
}

/** DeepSeek Chat API 不支持图片输入：图片已由 Harness 落盘，提示模型在回答中说明。 */
function withImageNote(prompt: string, imagePaths?: string[]): string {
  if (!imagePaths?.length) return prompt;
  const list = imagePaths.join("、");
  return `${prompt}\n\n[用户附加了 ${imagePaths.length} 张图片，已保存到：${list}。当前模型不支持直接读图，请在回答中说明这一限制。]`;
}

function emitUnavailable(
  sink: (ev: RuntimeEvent) => void,
  ctx: TurnContext,
  turnId: string,
  err: unknown,
): void {
  const reason = `无法连接 DeepSeek API：${errMessage(err)}`;
  sink({
    v: 1,
    type: "engine.unavailable",
    engine: "deepseek",
    reason,
    threadId: ctx.threadId,
    turnId,
  });
  sink({
    v: 1,
    type: "turn.failed",
    threadId: ctx.threadId,
    turnId,
    code: "ENGINE_UNAVAILABLE",
    messageZh: reason,
  });
}

function noopHandle(turnId: string): TurnHandle {
  return { turnId, interrupt: async () => {} };
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
