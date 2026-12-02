import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentUsage, UsageWindow } from "@botmaestro/protocol";

/**
 * Codex 官方用量读取（移植自 antumi packages/core/src/agents/codex/codex-usage.ts，MIT）。
 * 端点即 Codex CLI `/status` 背后的接口；仅 ChatGPT 登录有 plan 限额。
 */
const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const USAGE_TIMEOUT_MS = 10_000;
const SESSION_SECONDS = 300 * 60;
const WEEK_SECONDS = 10_080 * 60;
// 旧版 Codex 报的窗口长度会差一分钟。
const WINDOW_TOLERANCE_SECONDS = 60;

// ── auth.json（形状参照 Codex CLI 实际文件；字段全部宽容处理）──────────
type CodexTokens = { accessToken: string; accountId: string | null };
type CodexAuth = { type: "chatgpt"; tokens: CodexTokens } | { type: "api-key" } | null;

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function readCodexAuth(home?: string): Promise<CodexAuth> {
  const dir = home ?? process.env.CODEX_HOME ?? join(homedir(), ".codex");
  let raw: string;
  try {
    raw = await readFile(join(dir, "auth.json"), "utf8");
  } catch {
    return null;
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const apiKey = asString(record.OPENAI_API_KEY);
  const tokens = record.tokens;
  if (typeof tokens === "object" && tokens !== null) {
    const accessToken = asString((tokens as Record<string, unknown>).access_token);
    if (accessToken) {
      return {
        type: "chatgpt",
        tokens: { accessToken, accountId: asString((tokens as Record<string, unknown>).account_id) },
      };
    }
  }
  return apiKey ? { type: "api-key" } : null;
}

// ── 用量响应（服务端未公开文档，字段全部 optional + catch）─────────────
type RawWindow = { used_percent?: unknown; limit_window_seconds?: unknown; reset_at?: unknown };

function classify(seconds: number | null): "five-hour" | "weekly" | null {
  if (seconds === null) return null;
  if (Math.abs(seconds - SESSION_SECONDS) <= WINDOW_TOLERANCE_SECONDS) return "five-hour";
  return Math.abs(seconds - WEEK_SECONDS) <= WINDOW_TOLERANCE_SECONDS ? "weekly" : null;
}

function windowOf(
  usedPercent: unknown,
  windowSeconds: number | null,
  resetsAtSeconds: number | null,
  fallback: "five-hour" | "weekly",
): UsageWindow | null {
  if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent)) return null;
  const kind = classify(windowSeconds) ?? fallback;
  const resetsAt = resetsAtSeconds !== null ? resetsAtSeconds * 1000 : null;
  const lengthMs = (windowSeconds ?? (kind === "five-hour" ? SESSION_SECONDS : WEEK_SECONDS)) * 1000;
  // 无重置时间的窗口无法参与节奏判断，跳过（协议 resetsAt 为必填）。
  if (resetsAt === null) return null;
  return {
    kind,
    usedPercent: Math.min(100, Math.max(0, usedPercent)),
    resetsAt,
    windowStartsAt: resetsAt - lengthMs,
  };
}

function toWindow(raw: RawWindow | null | undefined, fallback: "five-hour" | "weekly"): UsageWindow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const seconds = typeof raw.limit_window_seconds === "number" && Number.isFinite(raw.limit_window_seconds) ? raw.limit_window_seconds : null;
  const resetsAt = typeof raw.reset_at === "number" && Number.isFinite(raw.reset_at) ? raw.reset_at : null;
  return windowOf(raw.used_percent, seconds, resetsAt, fallback);
}

/** 解析 /wham/usage 响应；primary 一般是 5 小时窗口、secondary 是周窗口，有时长字段时以其为准。 */
export function parseCodexUsage(body: unknown): UsageWindow[] {
  if (typeof body !== "object" || body === null) return [];
  const rateLimit = (body as Record<string, unknown>).rate_limit;
  if (typeof rateLimit !== "object" || rateLimit === null) return [];
  const record = rateLimit as Record<string, unknown>;
  const windows = [
    toWindow(record.primary_window as RawWindow | null | undefined, "five-hour"),
    toWindow(record.secondary_window as RawWindow | null | undefined, "weekly"),
  ];
  return windows.filter((window) => window !== null);
}

// 与 Codex CLI 同款请求头（移植自 antumi codexHeaders）。
function codexHeaders(tokens: CodexTokens): Record<string, string> {
  return {
    Authorization: `Bearer ${tokens.accessToken}`,
    "User-Agent": "codex-cli",
    "OpenAI-Beta": "codex-1",
    originator: "Codex Desktop",
    ...(tokens.accountId ? { "ChatGPT-Account-Id": tokens.accountId } : {}),
  };
}

/**
 * 读当前账号的用量窗口。任何失败（未登录 / 网络失败 / 字段变动）都返回 null，
 * 由上层显示「未知」而非报错（TECH v0.7 §10）。
 */
export async function readCodexUsage(home?: string): Promise<AgentUsage | null> {
  const auth = await readCodexAuth(home);
  if (!auth) return null;
  // API key 登录没有 ChatGPT plan 限额。
  if (auth.type !== "chatgpt") return null;
  let response: Response;
  try {
    response = await fetch(USAGE_URL, {
      headers: codexHeaders(auth.tokens),
      signal: AbortSignal.timeout(USAGE_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return null;
  }
  const windows = parseCodexUsage(body);
  return {
    engine: "codex",
    windows,
    fetchedAt: Date.now(),
  };
}
