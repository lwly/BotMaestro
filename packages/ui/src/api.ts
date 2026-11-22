import type {
  Channel,
  ChannelRoster,
  HealthResponse,
  RuntimeEvent,
} from "@botmaestro/protocol";
import { RuntimeEventSchema } from "@botmaestro/protocol";

/** 开发态走 Vite proxy；生产态与 Harness 同端口直连。 */
const API = import.meta.env.DEV ? "/api" : "";

export async function fetchChannels(): Promise<Channel[]> {
  const res = await fetch(`${API}/channels`);
  if (!res.ok) throw new Error("加载频道失败");
  const body = (await res.json()) as { channels: Channel[] };
  return body.channels;
}

export async function fetchRoster(channelId: string): Promise<ChannelRoster> {
  const res = await fetch(`${API}/channels/${channelId}/roster`);
  if (!res.ok) throw new Error("加载 roster 失败");
  return res.json() as Promise<ChannelRoster>;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API}/health`);
  if (!res.ok) throw new Error("Harness 未连接");
  return res.json() as Promise<HealthResponse>;
}

export type TranscriptLine =
  | { kind: "message"; role: string; text: string; ts: string }
  | { kind: "runtime"; sseId: string; event: RuntimeEvent };

export async function clearTranscript(threadId: string): Promise<void> {
  const res = await fetch(`${API}/transcripts/${encodeURIComponent(threadId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("清空会话失败");
}

const ENGINE_LABEL: Record<string, string> = {
  cursor: "Cursor Agent",
  codex: "Codex",
  codebuddy: "CodeBuddy",
};

export function engineLabel(engine: string): string {
  return ENGINE_LABEL[engine] ?? engine;
}

export async function fetchTranscript(
  threadId: string,
): Promise<TranscriptLine[]> {
  const res = await fetch(`${API}/transcripts/${encodeURIComponent(threadId)}`);
  if (!res.ok) return [];
  const body = (await res.json()) as { lines: TranscriptLine[] };
  return body.lines;
}

export async function sendTeamMessage(
  channelId: string,
  teamId: string,
  text: string,
): Promise<{ turnId: string; threadId: string }> {
  const res = await fetch(
    `${API}/channels/${channelId}/teams/${teamId}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    },
  );
  if (res.status === 409) {
    throw new Error("当前小队会话正在生成中");
  }
  if (!res.ok) throw new Error("发送失败");
  return res.json() as Promise<{ turnId: string; threadId: string }>;
}

export async function sendMessage(
  channelId: string,
  botId: string,
  text: string,
): Promise<{ turnId: string; threadId: string }> {
  const res = await fetch(
    `${API}/channels/${channelId}/bots/${botId}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    },
  );
  if (res.status === 409) {
    throw new Error("当前会话正在生成中");
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(err?.error?.message ?? "发送失败");
  }
  return res.json() as Promise<{ turnId: string; threadId: string }>;
}

export function parseRuntimeEvent(data: string): RuntimeEvent {
  return RuntimeEventSchema.parse(JSON.parse(data));
}

export async function postApproval(
  approvalId: string,
  decision: "allow_once" | "allow_dir" | "deny",
): Promise<void> {
  const res = await fetch(`${API}/approvals/${approvalId}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision }),
  });
  if (!res.ok) throw new Error("审批提交失败");
}

export async function interruptTurn(turnId: string): Promise<void> {
  const res = await fetch(`${API}/turns/${turnId}/interrupt`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("停止失败");
}

export function eventsUrl(channelId: string, botId: string, since?: string): string {
  const base = `${API}/channels/${channelId}/bots/${botId}/events`;
  return since ? `${base}?since=${encodeURIComponent(since)}` : base;
}

export function teamEventsUrl(
  channelId: string,
  teamId: string,
  since?: string,
): string {
  const base = `${API}/channels/${channelId}/teams/${teamId}/events`;
  return since ? `${base}?since=${encodeURIComponent(since)}` : base;
}