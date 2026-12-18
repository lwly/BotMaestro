import type {
  BotMeta,
  EngineApiKeys,
  EngineId,
  EngineSecretsStatus,
  HealthResponse,
  LoginRequest,
  ModelCatalog,
  Project,
  ProjectPatch,
  ProjectSessionList,
  ProbeResult,
  RefreshRequest,
  RegisterRequest,
  RuntimeEvent,
  Session,
  SessionCreate,
  SessionMeta,
  SessionPatch,
  SessionStatus,
  SendMessageResponse,
  SyncPolicy,
  SyncPolicyPatch,
  SyncStatus,
  McpServer,
  SkillRecord,
  TargetImpact,
  TargetType,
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

let tokenCache = "";

function metaToken(): string {
  if (typeof document === "undefined") return "";
  // 取最后一个：Harness 在 </head> 前注入真令牌；防止 dist 里烙有旧 meta 时取错
  const metas = document.querySelectorAll('meta[name="botmaestro-token"]');
  return metas[metas.length - 1]?.getAttribute("content") ?? "";
}

/** EventSource 不能设请求头，先把令牌放进缓存，再拼到 URL 上。 */
export async function ensureApiToken(): Promise<string> {
  if (tokenCache) return tokenCache;
  const fromMeta = metaToken();
  if (fromMeta) {
    tokenCache = fromMeta;
    return tokenCache;
  }
  const fromDesktop =
    typeof window === "undefined" ? undefined : window.botmaestroDesktop?.getApiToken;
  if (fromDesktop) {
    tokenCache = (await fromDesktop()) || "";
  }
  return tokenCache;
}

async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const token = await ensureApiToken();
  if (token) headers.set("x-botmaestro-token", token);
  return fetch(input, { ...init, headers });
}

async function readError(res: Response, fallback: string): Promise<string> {
  const err = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return err?.error?.message ?? fallback;
}

// ── 项目（原频道） ─────────────────────────────────────────────────────

export async function fetchProjects(): Promise<Project[]> {
  const res = await apiFetch(`${API}/projects`);
  if (!res.ok) throw new Error("加载项目失败");
  const body = (await res.json()) as { projects: Project[] };
  return body.projects;
}

export async function createProject(project: Project): Promise<Project> {
  const res = await apiFetch(`${API}/projects`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(project),
  });
  if (!res.ok) throw new Error(await readError(res, "创建项目失败"));
  return res.json() as Promise<Project>;
}

export async function patchProject(
  projectId: string,
  patch: ProjectPatch,
): Promise<Project> {
  const res = await apiFetch(`${API}/projects/${encodeURIComponent(projectId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readError(res, "保存项目失败"));
  return res.json() as Promise<Project>;
}

export async function deleteProject(projectId: string): Promise<void> {
  const res = await apiFetch(`${API}/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除项目失败"));
}

// ── 会话 ──────────────────────────────────────────────────────────────

/** 项目的会话列表（取代旧 roster）：session + 内联 target + preview。 */
export async function fetchProjectSessions(
  projectId: string,
): Promise<ProjectSessionList> {
  const res = await apiFetch(
    `${API}/projects/${encodeURIComponent(projectId)}/sessions`,
  );
  if (!res.ok) throw new Error("加载会话列表失败");
  return res.json() as Promise<ProjectSessionList>;
}

export async function fetchSession(sessionId: string): Promise<SessionMeta> {
  const res = await apiFetch(`${API}/sessions/${encodeURIComponent(sessionId)}`);
  if (!res.ok) throw new Error(await readError(res, "加载会话失败"));
  return res.json() as Promise<SessionMeta>;
}

export async function createSession(
  projectId: string,
  input: SessionCreate,
): Promise<SessionMeta> {
  const res = await apiFetch(
    `${API}/projects/${encodeURIComponent(projectId)}/sessions`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  if (!res.ok) throw new Error(await readError(res, "创建会话失败"));
  return res.json() as Promise<SessionMeta>;
}

export async function patchSession(
  sessionId: string,
  patch: SessionPatch,
): Promise<SessionMeta> {
  const res = await apiFetch(`${API}/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readError(res, "保存会话失败"));
  return res.json() as Promise<SessionMeta>;
}

export async function deleteSession(sessionId: string): Promise<void> {
  const res = await apiFetch(`${API}/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除会话失败"));
}

/** 删除 Bot/小队前的二次确认数据（OQ-N9）：引用该对象的会话数。 */
export async function fetchTargetImpact(
  targetType: TargetType,
  targetId: string,
): Promise<TargetImpact> {
  const res = await apiFetch(
    `${API}/${targetType === "bot" ? "bots" : "teams"}/${encodeURIComponent(targetId)}/impact`,
  );
  if (!res.ok) throw new Error(await readError(res, "加载影响统计失败"));
  return res.json() as Promise<TargetImpact>;
}

// ── Bot / 小队（全局资源） ─────────────────────────────────────────────

export async function fetchBots(): Promise<BotMeta[]> {
  const res = await apiFetch(`${API}/bots`);
  if (!res.ok) throw new Error("加载 Bot 失败");
  const body = (await res.json()) as { bots: BotMeta[] };
  return body.bots;
}

export async function createBot(bot: BotMeta): Promise<BotMeta> {
  const res = await apiFetch(`${API}/bots`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bot),
  });
  if (!res.ok) throw new Error(await readError(res, "创建 Bot 失败"));
  return res.json() as Promise<BotMeta>;
}

export async function updateBot(
  botId: string,
  patch: {
    name?: string;
    engine?: string;
    model?: string | null;
    prompt?: string | null;
    skillIds?: string[];
    mcpServerIds?: string[];
  },
): Promise<BotMeta> {
  const res = await apiFetch(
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

export async function fetchSkills(): Promise<SkillRecord[]> {
  const res = await apiFetch(`${API}/skills`);
  if (!res.ok) throw new Error(await readError(res, "加载技能失败"));
  const body = (await res.json()) as { skills: SkillRecord[] };
  return body.skills;
}

export async function createSkill(path: string): Promise<SkillRecord> {
  const res = await apiFetch(`${API}/skills`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!res.ok) throw new Error(await readError(res, "添加技能失败"));
  return res.json() as Promise<SkillRecord>;
}

export async function deleteSkill(id: string): Promise<void> {
  const res = await apiFetch(`${API}/skills/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除技能失败"));
}

export async function fetchMcpServers(): Promise<McpServer[]> {
  const res = await apiFetch(`${API}/mcp-servers`);
  if (!res.ok) throw new Error(await readError(res, "加载 MCP 失败"));
  const body = (await res.json()) as { servers: McpServer[] };
  return body.servers;
}

export async function createMcpServer(
  server: McpServer,
): Promise<McpServer> {
  const res = await apiFetch(`${API}/mcp-servers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(server),
  });
  if (!res.ok) throw new Error(await readError(res, "添加 MCP 失败"));
  return res.json() as Promise<McpServer>;
}

export async function deleteMcpServer(id: string): Promise<void> {
  const res = await apiFetch(`${API}/mcp-servers/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除 MCP 失败"));
}

export async function deleteBot(botId: string): Promise<void> {
  const res = await apiFetch(`${API}/bots/${encodeURIComponent(botId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除 Bot 失败"));
}

export async function fetchTeams(): Promise<TeamMeta[]> {
  const res = await apiFetch(`${API}/teams`);
  if (!res.ok) throw new Error("加载小队失败");
  const body = (await res.json()) as { teams: TeamMeta[] };
  return body.teams;
}

export async function createTeam(team: TeamMeta): Promise<TeamMeta> {
  const res = await apiFetch(`${API}/teams`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(team),
  });
  if (!res.ok) throw new Error(await readError(res, "创建小队失败"));
  return res.json() as Promise<TeamMeta>;
}

export async function updateTeam(
  teamId: string,
  patch: { name?: string; captainBotId?: string; memberBotIds?: string[] },
): Promise<TeamMeta> {
  const res = await apiFetch(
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
  const res = await apiFetch(`${API}/teams/${encodeURIComponent(teamId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "删除小队失败"));
}

// ── 消息 / 事件 / 审批 ─────────────────────────────────────────────────

export type ImageAttachment = { mime: string; base64: string };

/** 统一消息入口（Bot 与小队会话共用）。 */
export async function sendMessage(
  sessionId: string,
  text: string,
  images?: ImageAttachment[],
  attach?: { skillIds?: string[]; mcpServerIds?: string[] },
): Promise<SendMessageResponse> {
  const skillIds = attach?.skillIds?.filter(Boolean);
  const mcpServerIds = attach?.mcpServerIds?.filter(Boolean);
  const res = await apiFetch(
    `${API}/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text,
        ...(images?.length ? { images } : {}),
        ...(skillIds?.length ? { skillIds } : {}),
        ...(mcpServerIds?.length ? { mcpServerIds } : {}),
      }),
    },
  );
  if (res.status === 409) {
    throw new Error("当前会话正在生成中");
  }
  if (!res.ok) throw new Error(await readError(res, "发送失败"));
  return res.json() as Promise<SendMessageResponse>;
}

export function sessionEventsUrl(sessionId: string, since?: string): string {
  const url = new URL(
    `${API}/sessions/${encodeURIComponent(sessionId)}/events`,
    "http://localhost",
  );
  if (since) url.searchParams.set("since", since);
  if (tokenCache) url.searchParams.set("token", tokenCache);
  return `${url.pathname}${url.search}`;
}

export function parseRuntimeEvent(data: string): RuntimeEvent {
  return RuntimeEventSchema.parse(JSON.parse(data));
}

export async function postApproval(
  approvalId: string,
  decision: "allow_once" | "allow_dir" | "deny",
): Promise<void> {
  const res = await apiFetch(`${API}/approvals/${approvalId}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision }),
  });
  if (!res.ok) throw new Error("审批提交失败");
}

export async function interruptTurn(turnId: string): Promise<void> {
  const res = await apiFetch(`${API}/turns/${turnId}/interrupt`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("停止失败");
}

// ── 健康检查 / 设置 / 引擎 ─────────────────────────────────────────────

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await apiFetch(`${API}/health`);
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
  const res = await apiFetch(`${API}/settings`);
  if (!res.ok) throw new Error("加载设置失败");
  const body = (await res.json()) as { settings: SettingsPayload };
  return body.settings;
}

/** Session-only engine keys — Harness must not persist these to settings.json. */
export async function patchEngineApiKeys(
  engineApiKeys: EngineApiKeys,
): Promise<SettingsPayload> {
  const res = await apiFetch(`${API}/settings`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ engineApiKeys }),
  });
  if (!res.ok) throw new Error(await readError(res, "保存密钥失败"));
  const body = (await res.json()) as { settings: SettingsPayload };
  return body.settings;
}

export async function fetchEnginesStatus(): Promise<ProbeResult[]> {
  const res = await apiFetch(`${API}/engines/status`);
  if (!res.ok) throw new Error("加载引擎状态失败");
  const body = (await res.json()) as { engines: ProbeResult[] };
  return body.engines;
}

export async function fetchEngineModels(engine: EngineId): Promise<ModelCatalog> {
  const res = await apiFetch(`${API}/engines/${encodeURIComponent(engine)}/models`);
  if (!res.ok) throw new Error("加载模型列表失败");
  return res.json() as Promise<ModelCatalog>;
}

// ── 账号 / 云端同步（M5-Sync） ─────────────────────────────────────────

/** Sync Client 已挂载（M5-Sync）；保留常量供旧测试兼容。 */
export const SYNC_COMING_SOON = false;

/** @deprecated 使用 SYNC_COMING_SOON */
export const ACCOUNT_SYNC_COMING_SOON = SYNC_COMING_SOON;

export async function fetchSessionStatus(): Promise<SessionStatus> {
  const res = await apiFetch(`${API}/account/session`);
  if (!res.ok) throw new Error(await readError(res, "加载登录态失败"));
  return res.json() as Promise<SessionStatus>;
}

export async function loginAccount(body: LoginRequest): Promise<Session> {
  const res = await apiFetch(`${API}/account/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res, "登录失败"));
  return res.json() as Promise<Session>;
}

export async function registerAccount(body: RegisterRequest): Promise<Session> {
  const res = await apiFetch(`${API}/account/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res, "注册失败"));
  return res.json() as Promise<Session>;
}

export async function logoutAccount(): Promise<void> {
  const res = await apiFetch(`${API}/account/logout`, { method: "POST" });
  if (!res.ok) throw new Error(await readError(res, "退出失败"));
}

export async function refreshAccount(body: RefreshRequest): Promise<Session> {
  const res = await apiFetch(`${API}/account/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res, "刷新登录态失败"));
  return res.json() as Promise<Session>;
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  const res = await apiFetch(`${API}/sync/status`);
  if (!res.ok) throw new Error(await readError(res, "加载同步状态失败"));
  return res.json() as Promise<SyncStatus>;
}

export async function patchSyncPolicy(
  patch: SyncPolicyPatch,
): Promise<SyncStatus> {
  const res = await apiFetch(`${API}/sync/policy`, {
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
  const res = await apiFetch(`${API}/sync/run`, {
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
  const res = await apiFetch(`${API}/sync/cloud-data/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ keepLocal }),
  });
  if (!res.ok) throw new Error(await readError(res, "删除云端数据失败"));
  return res.json() as Promise<{ deleted: true; keepLocal: boolean }>;
}

// ── Transcript（threadId ≡ sessionId） ─────────────────────────────────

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
  const res = await apiFetch(`${API}/transcripts/${encodeURIComponent(threadId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("清空会话失败");
}

export async function fetchTranscript(
  threadId: string,
): Promise<TranscriptLine[]> {
  const res = await apiFetch(`${API}/transcripts/${encodeURIComponent(threadId)}`);
  if (!res.ok) return [];
  const body = (await res.json()) as { lines: TranscriptLine[] };
  return body.lines;
}

const ENGINE_LABEL: Record<string, string> = {
  cursor: "Cursor Agent",
  codex: "Codex",
  codebuddy: "CodeBuddy",
  deepseek: "dsh",
  devin: "Devin",
  claude: "Claude Code",
  opencode: "OpenCode",
  kiro: "Kiro",
  copilot: "GitHub Copilot",
  qoder: "Qoder",
  qodercn: "Qoder CN",
  grok: "Grok Build",
  gemini: "Gemini CLI",
};

export function engineLabel(engine: string): string {
  return ENGINE_LABEL[engine] ?? engine;
}

// ── 远程指挥（relay / 手机配对） ─────────────────────────────────────

export type RelayStatusInfo = {
  enabled: boolean;
  connected: boolean;
  status: "disabled" | "connecting" | "online" | "reconnecting";
  url: string;
  deviceId: string | null;
};

export async function fetchRelayStatus(): Promise<RelayStatusInfo> {
  const res = await apiFetch(`${API}/relay/status`);
  if (!res.ok) throw new Error("加载远程指挥状态失败");
  return res.json() as Promise<RelayStatusInfo>;
}

/** 修改云端中转地址（ws:// 或 wss://）：持久化并立即重连。 */
export async function saveRelayUrl(url: string): Promise<RelayStatusInfo> {
  const res = await apiFetch(`${API}/relay/url`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw new Error(await readError(res, "保存云端地址失败"));
  return res.json() as Promise<RelayStatusInfo>;
}

export type PairingCodeInfo = {
  code: string;
  expiresAt: string;
  qrPayload: { relayUrl: string; deviceId: string; code: string; contentKey?: string };
};

/** 生成一次性配对码（5 分钟过期）；需 Harness 已启用并连上云端。 */
export async function createPairingCode(): Promise<PairingCodeInfo> {
  const res = await apiFetch(`${API}/relay/pairing-code`, { method: "POST" });
  if (!res.ok) throw new Error(await readError(res, "生成配对码失败"));
  return res.json() as Promise<PairingCodeInfo>;
}

// ── M2-5：引擎账号管理 / 设备权限 / 用量 ─────────────────────────────

import type { AgentUsage, EngineAccountMeta, MobileDevice, UsageSnapshotDto } from "@botmaestro/protocol";
export type { AgentUsage, EngineAccountMeta, MobileDevice, UsageSnapshotDto };

export type EngineAccountsInfo = {
  defaultDir: string | null;
  accounts: EngineAccountMeta[];
};

export async function fetchEngineAccounts(engineId: string): Promise<EngineAccountsInfo> {
  const res = await apiFetch(`${API}/engines/${encodeURIComponent(engineId)}/accounts`);
  if (!res.ok) throw new Error(await readError(res, "加载账号列表失败"));
  return res.json() as Promise<EngineAccountsInfo>;
}

export async function createEngineAccount(
  engineId: string,
  label: string,
  id?: string,
): Promise<EngineAccountMeta> {
  const res = await apiFetch(`${API}/engines/${encodeURIComponent(engineId)}/accounts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label, ...(id ? { id } : {}) }),
  });
  if (!res.ok) throw new Error(await readError(res, "创建账号失败"));
  return res.json() as Promise<EngineAccountMeta>;
}

export async function removeEngineAccount(engineId: string, accountId: string): Promise<void> {
  const res = await apiFetch(
    `${API}/engines/${encodeURIComponent(engineId)}/accounts/${encodeURIComponent(accountId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) throw new Error(await readError(res, "删除账号失败"));
}

/** 在账号 env 下发起登录（不等待完成）；登录状态经引擎状态轮询。 */
export async function loginEngineAccount(
  engineId: string,
  accountId: string,
): Promise<{ started: boolean; pid: number }> {
  const res = await apiFetch(
    `${API}/engines/${encodeURIComponent(engineId)}/accounts/${encodeURIComponent(accountId)}/login`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error(await readError(res, "发起登录失败"));
  return res.json() as Promise<{ started: boolean; pid: number }>;
}

export async function fetchMobileDevices(): Promise<MobileDevice[]> {
  const res = await apiFetch(`${API}/mobile/devices`);
  if (!res.ok) throw new Error(await readError(res, "加载设备列表失败"));
  const body = (await res.json()) as { devices: MobileDevice[] };
  return body.devices;
}

/** 升降档即电脑端确认（view 只读 / operate 可操作）。 */
export async function setMobileDevicePerm(deviceId: string, perm: "view" | "operate"): Promise<MobileDevice> {
  const res = await apiFetch(`${API}/mobile/devices/${encodeURIComponent(deviceId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ perm }),
  });
  if (!res.ok) throw new Error(await readError(res, "修改设备权限失败"));
  const body = (await res.json()) as { device: MobileDevice };
  return body.device;
}

export async function unbindMobileDevice(deviceId: string): Promise<void> {
  const res = await apiFetch(`${API}/mobile/devices/${encodeURIComponent(deviceId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "解绑设备失败"));
}

export async function fetchUsageSnapshot(): Promise<UsageSnapshotDto> {
  const res = await apiFetch(`${API}/engines/usage`);
  if (!res.ok) throw new Error(await readError(res, "加载用量失败"));
  return res.json() as Promise<UsageSnapshotDto>;
}

export async function refreshUsage(): Promise<UsageSnapshotDto> {
  const res = await apiFetch(`${API}/engines/usage/refresh`, { method: "POST" });
  if (!res.ok) throw new Error(await readError(res, "刷新用量失败"));
  return res.json() as Promise<UsageSnapshotDto>;
}

// ── M3-5/6：任务看板 + 定时任务 ───────────────────────────────────────

import type { ScheduleRecord, Task } from "@botmaestro/protocol";
export type { ScheduleRecord, Task };

export async function listTasks(projectId?: string): Promise<Task[]> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  const res = await apiFetch(`${API}/tasks${qs}`);
  if (!res.ok) throw new Error(await readError(res, "加载任务失败"));
  const body = (await res.json()) as { tasks: Task[] };
  return body.tasks;
}

export async function createTask(input: {
  projectId: string;
  title: string;
  detail?: string;
  targetType: "bot" | "team";
  targetId: string;
}): Promise<Task> {
  const res = await apiFetch(`${API}/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await readError(res, "创建任务失败"));
  const body = (await res.json()) as { task: Task };
  return body.task;
}

export type TaskAction =
  | { op: "moves"; to: string }
  | { op: "start"; repoDir?: string }
  /** M5-1 两阶段：setup 建环境（状态不变）、check 预检通过才 running。 */
  | { op: "setup"; repoDir?: string }
  | { op: "check" }
  | { op: "review"; verdict: "accept" | "revise" | "redo"; note?: string }
  | { op: "discard"; reason: string };

export async function taskAction(taskId: string, action: TaskAction): Promise<Task> {
  const path =
    action.op === "moves"
      ? { url: `${API}/tasks/${taskId}/moves`, body: { to: action.to } }
      : action.op === "start"
        ? { url: `${API}/tasks/${taskId}/start`, body: action.repoDir ? { repoDir: action.repoDir } : {} }
        : action.op === "setup"
          ? { url: `${API}/tasks/${taskId}/setup`, body: action.repoDir ? { repoDir: action.repoDir } : {} }
          : action.op === "check"
            ? { url: `${API}/tasks/${taskId}/check`, body: {} }
            : action.op === "review"
              ? { url: `${API}/tasks/${taskId}/review`, body: { verdict: action.verdict, ...(action.note ? { note: action.note } : {}) } }
              : { url: `${API}/tasks/${taskId}/discard`, body: { reason: action.reason } };
  const res = await apiFetch(path.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(path.body),
  });
  if (!res.ok) throw new Error(await readError(res, "任务操作失败"));
  const body = (await res.json()) as { task?: Task; redoOf?: Task };
  return body.redoOf ?? body.task ?? ({} as Task);
}

/** M5-1：计算并返回任务改动统计（相对 baseSha；结果缓存到 task.change）。 */
export async function computeTaskChange(taskId: string): Promise<Task> {
  const res = await apiFetch(`${API}/tasks/${encodeURIComponent(taskId)}/change`);
  if (!res.ok) throw new Error(await readError(res, "计算任务改动失败"));
  const body = (await res.json()) as { task?: Task };
  return body.task ?? ({} as Task);
}

export async function listSchedules(): Promise<ScheduleRecord[]> {
  const res = await apiFetch(`${API}/schedules`);
  if (!res.ok) throw new Error(await readError(res, "加载定时任务失败"));
  const body = (await res.json()) as { schedules: ScheduleRecord[] };
  return body.schedules;
}

export async function patchSchedule(id: string, enabled: boolean): Promise<void> {
  const res = await apiFetch(`${API}/schedules/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error(await readError(res, "修改定时任务失败"));
}

export async function deleteSchedule(id: string): Promise<void> {
  const res = await apiFetch(`${API}/schedules/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await readError(res, "删除定时任务失败"));
}

/** 新建定时任务（session-send 最小集）。 */
export async function createSchedule(input: {
  sessionId: string;
  message: string;
  trigger: { everyMinutes: number } | { at: string };
}): Promise<ScheduleRecord> {
  const res = await apiFetch(`${API}/schedules`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      target: { kind: "session-send", sessionId: input.sessionId, message: input.message },
      trigger: input.trigger,
      enabled: true,
    }),
  });
  if (!res.ok) throw new Error(await readError(res, "创建定时任务失败"));
  const body = (await res.json()) as { schedule: ScheduleRecord };
  return body.schedule;
}
