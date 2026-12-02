import { useEffect, useRef, useState } from "react";
import type { BotMeta, ProbeResult, TeamMeta } from "@botmaestro/protocol";
import type { SessionStatus, SyncStatus } from "../api.js";
import {
  SYNC_COMING_SOON,
  createPairingCode,
  deleteCloudData,
  fetchRelayStatus,
  fetchSessionStatus,
  fetchSyncStatus,
  loginAccount,
  logoutAccount,
  patchSyncPolicy,
  registerAccount,
  runSync,
  saveRelayUrl,
} from "../api.js";
import type { PairingCodeInfo, RelayStatusInfo } from "../api.js";
import {
  BotManageSection,
  EngineStatusSection,
  TeamManageSection,
} from "./ManagePanel.js";
import { McpSettings, SkillSettings } from "./CapabilitySettings.js";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import { QrCode } from "./QrCode.js";
import {
  isDesktopShell,
  loadEngineSecretsStatus,
  saveEngineApiKey,
} from "../util/engine-secrets.js";

type Props = {
  open: boolean;
  onClose: () => void;
  bots: BotMeta[];
  teams: TeamMeta[];
  engines: ProbeResult[];
  onRefreshEngines: () => void;
  onCreateBot: () => void;
  onEditBot: (bot: BotMeta) => void;
  onDeleteBot: (bot: BotMeta) => void;
  onCreateTeam: () => void;
  onEditTeam: (team: TeamMeta) => void;
  onDeleteTeam: (team: TeamMeta) => void;
};

type SettingsTab =
  | "account"
  | "sync"
  | "relay"
  | "bots"
  | "teams"
  | "skills"
  | "mcp"
  | "engines";

const SETTINGS_TABS: Array<{ key: SettingsTab; label: string }> = [
  { key: "account", label: "账号" },
  { key: "sync", label: "同步" },
  { key: "relay", label: "远程指挥" },
  { key: "bots", label: "Bot 管理" },
  { key: "teams", label: "小队管理" },
  { key: "skills", label: "技能" },
  { key: "mcp", label: "MCP" },
  { key: "engines", label: "引擎密钥" },
];

const SYNC_PHASE_LABEL: Record<string, string> = {
  idle: "空闲",
  syncing: "同步中",
  error: "出错",
  paused: "已暂停",
  logged_out: "未登录",
};

function formatSyncTime(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  try {
    return new Date(t).toLocaleString();
  } catch {
    return iso;
  }
}

export function SettingsModal({
  open,
  onClose,
  bots,
  teams,
  engines,
  onRefreshEngines,
  onCreateBot,
  onEditBot,
  onDeleteBot,
  onCreateTeam,
  onEditTeam,
  onDeleteTeam,
}: Props) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("account");
  const [cursorKey, setCursorKey] = useState("");
  const [deepseekKey, setDeepseekKey] = useState("");
  const [cursorDirty, setCursorDirty] = useState(false);
  const [deepseekDirty, setDeepseekDirty] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [configuredDeepseek, setConfiguredDeepseek] = useState(false);
  const [keychain, setKeychain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<SessionStatus | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [relay, setRelay] = useState<RelayStatusInfo | null>(null);
  const [relayUrlInput, setRelayUrlInput] = useState("");
  const [relayUrlDirty, setRelayUrlDirty] = useState(false);
  const relayUrlDirtyRef = useRef(false);
  const [relayUrlBusy, setRelayUrlBusy] = useState(false);
  const [relayUrlError, setRelayUrlError] = useState<string | null>(null);
  const [relayUrlMessage, setRelayUrlMessage] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingCodeInfo | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingLeftSec, setPairingLeftSec] = useState(0);

  useEffect(() => {
    if (!open) return;
    setActiveTab("account");
    setCursorKey("");
    setDeepseekKey("");
    setCursorDirty(false);
    setDeepseekDirty(false);
    setMessage(null);
    setError(null);
    setBusy(false);
    setEmail("");
    setPassword("");
    setAccountError(null);
    setAccountMessage(null);
    setAccountBusy(false);
    setSyncError(null);
    setSyncMessage(null);
    setSyncBusy(false);
    setPairing(null);
    setPairingError(null);
    setPairingBusy(false);
    setRelayUrlError(null);
    setRelayUrlMessage(null);
    setRelayUrlBusy(false);
    setRelayUrlDirty(false);
    void loadEngineSecretsStatus()
      .then(({ engineSecrets, desktopKeychain }) => {
        setConfigured(Boolean(engineSecrets.cursor));
        setConfiguredDeepseek(Boolean(engineSecrets.deepseek));
        setKeychain(desktopKeychain);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "加载设置失败");
      });
    void Promise.all([fetchSessionStatus(), fetchSyncStatus()])
      .then(([s, sy]) => {
        setSession(s);
        setSync(sy);
      })
      .catch(() => {
        setSession({ authenticated: false, session: null });
        setSync(null);
      });
    void fetchRelayStatus()
      .then((info) => {
        setRelay(info);
        setRelayUrlInput(info.url);
        relayUrlDirtyRef.current = false;
        setRelayUrlDirty(false);
      })
      .catch(() => setRelay(null));
  }, [open]);

  // 配对码 5 分钟倒计时
  useEffect(() => {
    if (!pairing) {
      setPairingLeftSec(0);
      return;
    }
    const tick = (): void => {
      const left = Math.max(
        0,
        Math.ceil((Date.parse(pairing.expiresAt) - Date.now()) / 1000),
      );
      setPairingLeftSec(left);
      if (left <= 0) setPairing(null);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [pairing]);

  // 远程指挥状态自动刷新：设置弹窗打开期间每 3s 轮询，
  // 保存重连 / 断线 / 恢复都能自动反映，无需手动刷新页面。
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      void fetchRelayStatus()
        .then((info) => {
          setRelay(info);
          if (!relayUrlDirtyRef.current) setRelayUrlInput(info.url);
          if (info.connected) setRelayUrlMessage(null);
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [open]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  const desktop = isDesktopShell();
  const storageHint = desktop
    ? keychain
      ? "桌面端：写入系统钥匙串（safeStorage），不明文落盘。"
      : "桌面端钥匙串不可用：仅会话内注入 Harness，不落盘；修好 OS 加密后可持久化。"
    : "Web：仅当前 Harness 进程会话内生效，不写入 settings.json。";

  const loggedIn = Boolean(session?.authenticated);
  const syncPhase = sync?.phase ?? "logged_out";

  const runAccount = (
    action: "login" | "register" | "logout",
  ): void => {
    if (accountBusy) return;
    setAccountBusy(true);
    setAccountError(null);
    setAccountMessage(null);

    const done = (next: SessionStatus, msg: string) => {
      setSession(next);
      setAccountMessage(msg);
      setPassword("");
      setAccountBusy(false);
    };
    const fail = (err: unknown) => {
      setAccountError(err instanceof Error ? err.message : "账号操作失败");
      setAccountBusy(false);
    };

    const refreshSync = () =>
      fetchSyncStatus()
        .then(setSync)
        .catch(() => setSync(null));

    if (action === "logout") {
      void logoutAccount()
        .then(() =>
          done({ authenticated: false, session: null }, "已退出登录"),
        )
        .then(() => refreshSync())
        .catch(fail);
      return;
    }

    const body = { email: email.trim(), password };
    if (action === "login") {
      void loginAccount(body)
        .then((s) =>
          done(
            { authenticated: true, session: s },
            `已登录：${s.email}`,
          ),
        )
        .then(() => refreshSync())
        .catch(fail);
      return;
    }

    void registerAccount(body)
      .then((s) =>
        done(
          { authenticated: true, session: s },
          `注册成功并已登录：${s.email}`,
        ),
      )
      .then(() => refreshSync())
      .catch(fail);
  };

  const syncEnabled = loggedIn && !SYNC_COMING_SOON;
  const policy = sync?.policy;

  const applySyncPolicy = (patch: {
    paused?: boolean;
    transcript?: "off" | "selected" | "all";
    clientEncryptTranscript?: boolean;
  }): void => {
    if (!syncEnabled || syncBusy) return;
    setSyncBusy(true);
    setSyncError(null);
    setSyncMessage(null);
    void patchSyncPolicy(patch)
      .then((next) => {
        setSync(next);
        setSyncMessage("同步策略已更新");
      })
      .catch((err: unknown) => {
        setSyncError(err instanceof Error ? err.message : "更新同步策略失败");
      })
      .finally(() => setSyncBusy(false));
  };

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button
        type="button"
        className="modal-backdrop"
        aria-label="关闭"
        onClick={onClose}
      />
      <div className="modal-panel settings-panel">
        <header className="modal-header">
          <h2>设置</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="settings-body">
          <nav className="settings-side" role="tablist" aria-label="设置分类">
            {SETTINGS_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                className={`settings-side-item${
                  activeTab === tab.key ? " active" : ""
                }`}
                onClick={() => setActiveTab(tab.key)}
              >
                <span className="settings-side-label">{tab.label}</span>
                {tab.key === "sync" && SYNC_COMING_SOON && (
                  <span className="coming-soon-badge">即将推出</span>
                )}
                {tab.key === "relay" && relay && (
                  <span
                    className={`status ${
                      relay.connected ? "ok" : relay.enabled ? "bad" : ""
                    }`}
                  >
                    {relay.enabled
                      ? relay.connected
                        ? "已连接"
                        : "未连接"
                      : "未启用"}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="settings-content">

        {activeTab === "account" && (
        <section className="settings-section" aria-labelledby="settings-account">
          <div className="settings-section-head">
            <h3 id="settings-account">账号</h3>
          </div>
          <p className="form-hint">
            {loggedIn
              ? `已登录：${session?.session?.email ?? ""}`
              : "未登录 · 本机离线模式（与 v1.0 一致）"}
          </p>
          {loggedIn ? (
            <div className="form-grid">
              {accountMessage && <p className="form-ok">{accountMessage}</p>}
              {accountError && <p className="form-error">{accountError}</p>}
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={accountBusy}
                  onClick={() => runAccount("logout")}
                >
                  {accountBusy ? "处理中…" : "退出登录"}
                </button>
              </div>
            </div>
          ) : (
            <div className="form-grid">
              <label className="field">
                <span className="field-label">邮箱</span>
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={accountBusy}
                />
              </label>
              <label className="field">
                <span className="field-label">密码</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder="至少 8 位"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={accountBusy}
                />
              </label>
              {accountMessage && <p className="form-ok">{accountMessage}</p>}
              {accountError && <p className="form-error">{accountError}</p>}
              <div className="modal-actions">
                <button
                  type="button"
                  disabled={accountBusy || !email.trim() || password.length < 8}
                  onClick={() => runAccount("login")}
                >
                  {accountBusy ? "处理中…" : "登录"}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={accountBusy || !email.trim() || password.length < 8}
                  onClick={() => runAccount("register")}
                >
                  注册
                </button>
              </div>
            </div>
          )}
        </section>
        )}

        {activeTab === "sync" && (
        <section className="settings-section" aria-labelledby="settings-sync">
          <div className="settings-section-head">
            <h3 id="settings-sync">同步</h3>
          </div>
          <p className="form-hint sync-meta">
            <span
              className={`status ${
                syncPhase === "error" ? "bad" : loggedIn ? "ok" : ""
              }`}
            >
              {SYNC_PHASE_LABEL[syncPhase] ?? syncPhase}
            </span>
            <span>
              {sync?.lastSyncedAt
                ? `上次同步 ${formatSyncTime(sync.lastSyncedAt)}`
                : "尚未同步"}
            </span>
            {!loggedIn && <span>登录后可推拉</span>}
          </p>
          <p className="form-hint">
            默认同步项目 / 会话 / Bot / 小队元数据；transcript 默认关闭。
          </p>
          {sync?.lastError && (
            <p className="form-error">上次错误：{sync.lastError}</p>
          )}
          {syncMessage && <p className="form-ok">{syncMessage}</p>}
          {syncError && <p className="form-error">{syncError}</p>}
          <div className="form-grid">
            <label className="check-row">
              <input
                type="checkbox"
                disabled={!syncEnabled || syncBusy}
                checked={Boolean(policy?.paused)}
                onChange={(e) =>
                  applySyncPolicy({ paused: e.target.checked })
                }
              />
              暂停同步
            </label>
            <label className="field">
              <span className="field-label">Transcript 上传范围</span>
              <select
                disabled={!syncEnabled || syncBusy}
                value={policy?.transcript ?? "off"}
                onChange={(e) =>
                  applySyncPolicy({
                    transcript: e.target.value as "off" | "selected" | "all",
                  })
                }
              >
                <option value="off">关闭</option>
                <option value="selected">选定会话</option>
                <option value="all">全部</option>
              </select>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                disabled={!syncEnabled || syncBusy}
                checked={Boolean(policy?.clientEncryptTranscript)}
                onChange={(e) =>
                  applySyncPolicy({
                    clientEncryptTranscript: e.target.checked,
                  })
                }
              />
              Transcript 客户端加密后上传（默认关；密钥仅本机）
            </label>
            <div className="modal-actions">
              <button
                type="button"
                disabled={!syncEnabled || syncBusy || Boolean(policy?.paused)}
                onClick={() => {
                  if (!syncEnabled || syncBusy) return;
                  setSyncBusy(true);
                  setSyncError(null);
                  setSyncMessage(null);
                  void runSync("both")
                    .then(() => fetchSyncStatus())
                    .then((next) => {
                      setSync(next);
                      setSyncMessage(
                        syncPhase === "error" ? "已触发失败重试" : "已触发同步",
                      );
                    })
                    .catch((err: unknown) => {
                      setSyncError(
                        err instanceof Error ? err.message : "同步失败",
                      );
                    })
                    .finally(() => setSyncBusy(false));
                }}
              >
                {syncBusy
                  ? "处理中…"
                  : syncPhase === "error"
                    ? "失败重试"
                    : "立即同步"}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!syncEnabled || syncBusy}
                onClick={() => {
                  if (!syncEnabled || syncBusy) return;
                  if (
                    !window.confirm(
                      "确定删除云端同步副本？本机 Workspace 默认保留。",
                    )
                  ) {
                    return;
                  }
                  setSyncBusy(true);
                  setSyncError(null);
                  setSyncMessage(null);
                  void deleteCloudData(true)
                    .then(() => {
                      setSyncMessage("云端数据已删除（本机保留）");
                      return fetchSyncStatus();
                    })
                    .then(setSync)
                    .catch((err: unknown) => {
                      setSyncError(
                        err instanceof Error ? err.message : "删除失败",
                      );
                    })
                    .finally(() => setSyncBusy(false));
                }}
              >
                删除云端数据
              </button>
            </div>
          </div>
        </section>
        )}

        {activeTab === "relay" && (
        <section className="settings-section" aria-labelledby="settings-relay">
          <div className="settings-section-head">
            <h3 id="settings-relay">远程指挥</h3>
            {relay && (
              <span
                className={`status ${
                  relay.connected ? "ok" : relay.enabled ? "bad" : ""
                }`}
              >
                {relay.enabled
                  ? relay.connected
                    ? "云端已连接"
                    : "未连接"
                  : "未启用"}
              </span>
            )}
          </div>
          <p className="form-hint">
            用手机 App 远程查看会话、下发消息与审批。
            启用方式：以环境变量 <code>BOTMAESTRO_RELAY_ENABLED=true</code>{" "}
            启动 Harness，并运行云端中转（pnpm dev:relay）。
          </p>
          <div className="form-grid">
            {relay?.enabled && (
              <label className="field">
                <span className="field-label">云端地址</span>
                <input
                  type="text"
                  value={relayUrlInput}
                  placeholder="ws://127.0.0.1:8790/ws"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => {
                    setRelayUrlInput(e.target.value);
                    relayUrlDirtyRef.current = true;
                    setRelayUrlDirty(true);
                    setRelayUrlMessage(null);
                  }}
                />
              </label>
            )}
            <div className="modal-actions">
              {relay?.enabled && (
                <button
                  type="button"
                  disabled={relayUrlBusy}
                  onClick={() => {
                    if (relayUrlBusy) return;
                    const url = relayUrlInput.trim();
                    if (!/^wss?:\/\/.+/.test(url)) {
                      setRelayUrlError("云端地址必须是 ws:// 或 wss:// 开头");
                      return;
                    }
                    setRelayUrlBusy(true);
                    setRelayUrlError(null);
                    setRelayUrlMessage(null);
                    void saveRelayUrl(url)
                      .then((info) => {
                        setRelay(info);
                        setRelayUrlInput(info.url);
                        relayUrlDirtyRef.current = false;
                        setRelayUrlDirty(false);
                        setRelayUrlMessage("已保存，正在按新地址重连云端…");
                      })
                      .catch((err: unknown) => {
                        setRelayUrlError(
                          err instanceof Error ? err.message : "保存云端地址失败",
                        );
                      })
                      .finally(() => setRelayUrlBusy(false));
                  }}
                >
                  {relayUrlBusy ? "保存中…" : "保存并重连"}
                </button>
              )}
              <button
                type="button"
                disabled={!relay?.enabled || pairingBusy}
                onClick={() => {
                  if (!relay?.enabled || pairingBusy) return;
                  setPairingBusy(true);
                  setPairingError(null);
                  void createPairingCode()
                    .then(setPairing)
                    .catch((err: unknown) => {
                      setPairingError(
                        err instanceof Error ? err.message : "生成配对码失败",
                      );
                    })
                    .finally(() => setPairingBusy(false));
                }}
              >
                {pairingBusy
                  ? "生成中…"
                  : pairing
                    ? "重新生成配对码"
                    : "生成手机配对码"}
              </button>
            </div>
            {relayUrlMessage && (
              <p className="form-hint">{relayUrlMessage}</p>
            )}
            {relayUrlError && <p className="form-error">{relayUrlError}</p>}
            {pairingError && <p className="form-error">{pairingError}</p>}
            {pairing && (
              <div className="pairing-box">
                <QrCode
                  value={JSON.stringify({
                    relayUrl: pairing.qrPayload.relayUrl,
                    deviceId: pairing.qrPayload.deviceId,
                    code: pairing.qrPayload.code,
                    ...(pairing.qrPayload.contentKey
                      ? { contentKey: pairing.qrPayload.contentKey }
                      : {}),
                  })}
                />
                <p className="form-hint">
                  配对码：
                  <strong>
                    <code>{pairing.code}</code>
                  </strong>
                  （{Math.floor(pairingLeftSec / 60)}:
                  {String(pairingLeftSec % 60).padStart(2, "0")}
                  后过期，一次性使用）
                </p>
                <p className="form-hint">
                  手机 App 扫码即可绑定。只输配对码时请把下面的密钥一并粘贴到手机，云端看不到这串密钥。
                </p>
                {pairing.qrPayload.contentKey && (
                  <p className="form-hint">
                    加密密钥：
                    <code>{pairing.qrPayload.contentKey}</code>
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
        )}

        {activeTab === "bots" && (
          <BotManageSection
            bots={bots}
            engines={engines}
            onCreateBot={onCreateBot}
            onEditBot={onEditBot}
            onDeleteBot={onDeleteBot}
          />
        )}

        {activeTab === "teams" && (
          <TeamManageSection
            bots={bots}
            teams={teams}
            onCreateTeam={onCreateTeam}
            onEditTeam={onEditTeam}
            onDeleteTeam={onDeleteTeam}
          />
        )}

        {activeTab === "skills" && <SkillSettings />}
        {activeTab === "mcp" && <McpSettings />}

        {activeTab === "engines" && (
        <section className="settings-section" aria-labelledby="settings-engines">
          <div className="settings-section-head">
            <h3 id="settings-engines">引擎密钥</h3>
          </div>
          <form
            className="form-grid"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              setError(null);
              setMessage(null);
              const savedCursor = cursorDirty
                ? saveEngineApiKey("cursor", cursorKey).then((result) => {
                    const kept = Boolean(cursorKey.trim());
                    setConfigured(kept);
                    setCursorKey("");
                    return { kept, result };
                  })
                : Promise.resolve(null);
              const savedDeepseek = deepseekDirty
                ? saveEngineApiKey("deepseek", deepseekKey).then((result) => {
                    const kept = Boolean(deepseekKey.trim());
                    setConfiguredDeepseek(kept);
                    setDeepseekKey("");
                    return { kept, result };
                  })
                : Promise.resolve(null);
              void Promise.all([savedCursor, savedDeepseek])
                .then(([c, d]) => {
                  const keychainNow =
                    c?.result.available || d?.result.available || keychain;
                  setKeychain(keychainNow);
                  const noneKept = !(c?.kept || d?.kept);
                  setMessage(
                    noneKept
                      ? "未填写新密钥。"
                      : keychainNow
                        ? "已保存到系统钥匙串，并注入当前 Harness。"
                        : "已注入当前 Harness 会话（未落盘）。",
                  );
                  setCursorDirty(false);
                  setDeepseekDirty(false);
                  setBusy(false);
                })
                .catch((err: unknown) => {
                  setError(err instanceof Error ? err.message : "保存失败");
                  setBusy(false);
                });
            }}
          >
            <label className="field">
              <span className="field-label">Cursor API Key</span>
              <input
                type="password"
                autoComplete="off"
                placeholder={configured ? "已配置（留空并保存可清除）" : "可选"}
                value={cursorKey}
                onChange={(e) => {
                  setCursorKey(e.target.value);
                  setCursorDirty(true);
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">DeepSeek API Key</span>
              <input
                type="password"
                autoComplete="off"
                placeholder={
                  configuredDeepseek ? "已配置（留空并保存可清除）" : "可选"
                }
                value={deepseekKey}
                onChange={(e) => {
                  setDeepseekKey(e.target.value);
                  setDeepseekDirty(true);
                }}
              />
            </label>
            <p className="form-hint">{storageHint}</p>
            {configured && (
              <p className="form-hint">状态：Cursor 密钥已配置（不回显明文）。</p>
            )}
            {configuredDeepseek && (
              <p className="form-hint">
                状态：DeepSeek 密钥已配置（不回显明文）。
              </p>
            )}
            {message && <p className="form-ok">{message}</p>}
            {error && <p className="form-error">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>
                关闭
              </button>
              <button type="submit" disabled={busy}>
                {busy ? "保存中…" : "保存"}
              </button>
            </div>
          </form>
        </section>
        )}
        {activeTab === "engines" && (
          <EngineStatusSection
            engines={engines}
            onRefreshEngines={onRefreshEngines}
          />
        )}
          </div>
        </div>
      </div>
    </div>
  );
}
