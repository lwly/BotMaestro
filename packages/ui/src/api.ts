import type {
  BotMeta,
  Channel,
  ChannelRoster,
  EngineApiKeys,
  EngineId,
  EngineSecretsStatus,
  HealthResponse,
  LoginRequest,
  ModelCatalog,
  ProbeResult,
  RefreshRequest,
  RegisterRequest,
  RuntimeEvent,
  Session,
  SessionStatus,
  SyncPolicy,
  SyncPolicyPatch,
  SyncStatus,
  TeamMeta,
} from "@botmaestro/protocol";
import { RuntimeEventSchema } from "@botmaestro/protocol";

export type {
  LoginRequest,
  RegisterRequest,
  Session,
  SessionStatus,
  SyncPolicy,
  SyncStatus,
};

/** 开发态走 Vite proxy；生产态与 Harness 同端口直连。 */
const API = import.meta.env.DEV ? "/api" : "";

async function readError(res: Response, fallback: string): Promise<string> {
  const err = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return err?.error?.message ?? fallback;
}

export async function fetchChannels(): Promise<Channel[]> {
  const res = await fetch(`${API}/channels`);
  if (!res.ok) throw new Error("加载频道失败");
  const body = (await res.json()) as { channels: Channel[] };
  return body.channels;
}

export async function createChannel(channel: Channel): Promise<Channel> {
  const res = await fetch(`${API}/channels`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(channel),
  });
  if (!res.ok) throw new Error(await readError(res, "创建频道失败"));
  return res.json() as Promise<Channel>;
}

export async function patchChannel(
  channelId: string,
  patch: Partial<Omit<Channel, "id">>,
): Promise<Channel> {
  const res = await fetch(`${API}/channels/${encodeURIComponent(channelId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readError(res, "更新频道失败"));
  return res.json() as Promise<Channel>;
}

export async function fetchRoster(channelId: string): Promise<ChannelRoster> {
  const res = await fetch(`${API}/channels/${channelId}/roster`);
  if (!res.ok) throw new Error("加载 roster 失败");
  return res.json() as Promise<ChannelRoster>;
}

export async function fetchBots(): Promise<BotMeta[]> {
  const res = await fetch(`${API}/bots`);
  if (!res.ok) throw new Error("加载 Bot 失败");
  const body = (await res.json()) as { bots: BotMeta[] };
  return body.bots;
}

export async function createBot(bot: BotMeta): Promise<BotMeta> {
  const res = await fetch(`${API}/bots`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bot),
  });
  if (!res.ok) throw new Error(await readError(res, "创建 Bot 失败"));
  return res.json() as Promise<BotMeta>;
}

export async function updateBot(
  botId: string,
  patch: { name?: string; engine?: string; model?: string | null; prompt?: string | null },
): Promise<BotMeta> {
  const res = await fetch(
    `${API}/bots/${encodeURIComponent(botId)}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) throw new Error(await readError(res, "保存 Bot 失败"));
  return res.json() as Promise<BotMeta>;
}

export async function deleteBot(botId: string): Promise<void> {
  const res = await fetch(`${API}/bots/${encodeURIComponent(botId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除 Bot 失败"));
}

export async function detachBotFromChannel(
  channelId: string,
  botId: string,
): Promise<void> {
  const res = await fetch(
    `${API}/channels/${encodeURIComponent(channelId)}/bots/${encodeURIComponent(botId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) throw new Error(await readError(res, "移出频道失败"));
}

export async function updateTeam(
  teamId: string,
  patch: { name?: string; captainBotId?: string; memberBotIds?: string[] },
): Promise<TeamMeta> {
  const res = await fetch(
    `${API}/teams/${encodeURIComponent(teamId)}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) throw new Error(await readError(res, "保存小队失败"));
  return res.json() as Promise<TeamMeta>;
}

export async function deleteTeam(teamId: string): Promise<void> {
  const res = await fetch(`${API}/teams/${encodeURIComponent(teamId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除小队失败"));
}

export async function detachTeamFromChannel(
  channelId: string,
  teamId: string,
): Promise<void> {
  const res = await fetch(
    `${API}/channels/${encodeURIComponent(channelId)}/teams/${encodeURIComponent(teamId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) throw new Error(await readError(res, "移出频道失败"));
}

export async function attachBotToChannel(
  channelId: string,
  botId: string,
): Promise<Channel> {
  const res = await fetch(
    `${API}/channels/${encodeURIComponent(channelId)}/bots/${encodeURIComponent(botId)}`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(await readError(res, "加入频道失败"));
  return res.json() as Promise<Channel>;
}

export async function fetchTeams(): Promise<TeamMeta[]> {
  const res = await fetch(`${API}/teams`);
  if (!res.ok) throw new Error("加载小队失败");
  const body = (await res.json()) as { teams: TeamMeta[] };
  return body.teams;
}

export async function createTeam(team: TeamMeta): Promise<TeamMeta> {
  const res = await fetch(`${API}/teams`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(team),
  });
  if (!res.ok) throw new Error(await readError(res, "创建小队失败"));
  return res.json() as Promise<TeamMeta>;
}

export async function attachTeamToChannel(
  channelId: string,
  teamId: string,
): Promise<Channel> {
  const res = await fetch(
    `${API}/channels/${encodeURIComponent(channelId)}/teams/${encodeURIComponent(teamId)}`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(await readError(res, "小队加入频道失败"));
  return res.json() as Promise<Channel>;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API}/health`);
  if (!res.ok) throw new Error("Harness 未连接");
  return res.json() as Promise<HealthResponse>;
}

export type SettingsPayload = {
  theme?: string;
  dataDir?: string;
  host?: string;
  port?: number;
  engineSecrets?: EngineSecretsStatus;
};

export async function fetchSettings(): Promise<SettingsPayload> {
  const res = await fetch(`${API}/settings`);
  if (!res.ok) throw new Error("加载设置失败");
  const body = (await res.json()) as { settings: SettingsPayload };
  return body.settings;
}

/** Session-only engine keys — Harness must not persist these to settings.json. */
export async function patchEngineApiKeys(
  engineApiKeys: EngineApiKeys,
): Promise<SettingsPayload> {
  const res = await fetch(`${API}/settings`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ engineApiKeys }),
  });
  if (!res.ok) throw new Error(await readError(res, "保存密钥失败"));
  const body = (await res.json()) as { settings: SettingsPayload };
  return body.settings;
}

export async function fetchEnginesStatus(): Promise<ProbeResult[]> {
  const res = await fetch(`${API}/engines/status`);
  if (!res.ok) throw new Error("加载引擎状态失败");
  const body = (await res.json()) as { engines: ProbeResult[] };
  return body.engines;
}

export async function fetchEngineModels(engine: EngineId): Promise<ModelCatalog> {
  const res = await fetch(`${API}/engines/${encodeURIComponent(engine)}/models`);
  if (!res.ok) throw new Error("加载模型列表失败");
  return res.json() as Promise<ModelCatalog>;
}

/**
 * Sync 仍属 M5-Sync；账号 HTTP 已落地（TECH §19 / SERVER §6.4）。
 */
/** Sync Client 已挂载（M5-Sync）；保留常量供旧测试兼容。 */
export const SYNC_COMING_SOON = false;

/** @deprecated 使用 SYNC_COMING_SOON */
export const ACCOUNT_SYNC_COMING_SOON = SYNC_COMING_SOON;

export async function fetchSessionStatus(): Promise<SessionStatus> {
  const res = await fetch(`${API}/account/session`);
  if (!res.ok) throw new Error(await readError(res, "加载登录态失败"));
  return res.json() as Promise<SessionStatus>;
}

export async function loginAccount(body: LoginRequest): Promise<Session> {
  const res = await fetch(`${API}/account/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res, "登录失败"));
  return res.json() as Promise<Session>;
}

export async function registerAccount(body: RegisterRequest): Promise<Session> {
  const res = await fetch(`${API}/account/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res, "注册失败"));
  return res.json() as Promise<Session>;
}

export async function logoutAccount(): Promise<void> {
  const res = await fetch(`${API}/account/logout`, { method: "POST" });
  if (!res.ok) throw new Error(await readError(res, "退出失败"));
}

export async function refreshAccount(body: RefreshRequest): Promise<Session> {
  const res = await fetch(`${API}/account/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res, "刷新登录态失败"));
  return res.json() as Promise<Session>;
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  const res = await fetch(`${API}/sync/status`);
  if (!res.ok) throw new Error(await readError(res, "加载同步状态失败"));
  return res.json() as Promise<SyncStatus>;
}

export async function patchSyncPolicy(
  patch: SyncPolicyPatch,
): Promise<SyncStatus> {
  const res = await fetch(`${API}/sync/policy`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readError(res, "更新同步策略失败"));
  return res.json() as Promise<SyncStatus>;
}

export async function runSync(
  direction: "push" | "pull" | "both" = "both",
): Promise<{ accepted: true; phase: SyncStatus["phase"] }> {
  const res = await fetch(`${API}/sync/run`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ direction }),
  });
  if (!res.ok) throw new Error(await readError(res, "触发同步失败"));
  return res.json() as Promise<{ accepted: true; phase: SyncStatus["phase"] }>;
}

export async function deleteCloudData(
  keepLocal = true,
): Promise<{ deleted: true; keepLocal: boolean }> {
  const res = await fetch(`${API}/sync/cloud-data/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ keepLocal }),
  });
  if (!res.ok) throw new Error(await readError(res, "删除云端数据失败"));
  return res.json() as Promise<{ deleted: true; keepLocal: boolean }>;
}

export type TranscriptLine =
  | {
      kind: "message";
      role: string;
      text: string;
      ts: string;
      images?: { mime: string; base64: string }[];
    }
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

export type ImageAttachment = { mime: string; base64: string };

export async function sendTeamMessage(
  channelId: string,
  teamId: string,
  text: string,
  images?: ImageAttachment[],
): Promise<{ turnId: string; threadId: string }> {
  const res = await fetch(
    `${API}/channels/${channelId}/teams/${teamId}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, ...(images?.length ? { images } : {}) }),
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
  images?: ImageAttachment[],
): Promise<{ turnId: string; threadId: string }> {
  const res = await fetch(
    `${API}/channels/${channelId}/bots/${botId}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, ...(images?.length ? { images } : {}) }),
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