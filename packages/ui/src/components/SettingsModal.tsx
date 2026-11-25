import { useEffect, useState } from "react";
import type { SessionStatus, SyncStatus } from "../api.js";
import {
  SYNC_COMING_SOON,
  fetchSessionStatus,
  fetchSyncStatus,
  loginAccount,
  logoutAccount,
  registerAccount,
} from "../api.js";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import {
  isDesktopShell,
  loadEngineSecretsStatus,
  saveCursorApiKey,
} from "../util/engine-secrets.js";

type Props = {
  open: boolean;
  onClose: () => void;
};

export function SettingsModal({ open, onClose }: Props) {
  const [cursorKey, setCursorKey] = useState("");
  const [configured, setConfigured] = useState(false);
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

  useEffect(() => {
    if (!open) return;
    setCursorKey("");
    setMessage(null);
    setError(null);
    setBusy(false);
    setEmail("");
    setPassword("");
    setAccountError(null);
    setAccountMessage(null);
    setAccountBusy(false);
    void loadEngineSecretsStatus()
      .then(({ engineSecrets, desktopKeychain }) => {
        setConfigured(Boolean(engineSecrets.cursor));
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

    if (action === "logout") {
      void logoutAccount()
        .then(() =>
          done({ authenticated: false, session: null }, "已退出登录"),
        )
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
      .catch(fail);
  };

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button
        type="button"
        className="modal-backdrop"
        aria-label="关闭"
        onClick={onClose}
      />
      <div className="modal-panel">
        <header className="modal-header">
          <h2>设置</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>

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
              <label>
                邮箱
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={accountBusy}
                />
              </label>
              <label>
                密码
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

        <section className="settings-section" aria-labelledby="settings-sync">
          <div className="settings-section-head">
            <h3 id="settings-sync">同步</h3>
            {SYNC_COMING_SOON && (
              <span className="coming-soon-badge">即将推出</span>
            )}
          </div>
          <p className="form-hint">
            状态：{syncPhase}
            {sync?.lastSyncedAt
              ? ` · 上次 ${sync.lastSyncedAt}`
              : " · 尚未同步"}
            。默认不同步 transcript；客户端加密默认关闭。
          </p>
          <div className="form-grid settings-placeholder">
            <label className="check-row">
              <input type="checkbox" disabled checked={false} readOnly />
              暂停同步
            </label>
            <label>
              Transcript
              <select disabled aria-disabled="true" defaultValue="off">
                <option value="off">关闭</option>
                <option value="selected">选定会话</option>
                <option value="all">全部</option>
              </select>
            </label>
            <label className="check-row">
              <input type="checkbox" disabled checked={false} readOnly />
              Transcript 客户端加密后上传
            </label>
            <div className="modal-actions">
              <button type="button" disabled title="云端同步即将推出">
                立即同步
              </button>
              <button
                type="button"
                className="secondary"
                disabled
                title="云端同步即将推出"
              >
                删除云端数据
              </button>
            </div>
          </div>
        </section>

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
              void saveCursorApiKey(cursorKey)
                .then((result) => {
                  const kept = Boolean(cursorKey.trim());
                  setConfigured(kept);
                  setCursorKey("");
                  setMessage(
                    !kept
                      ? "已清除密钥。"
                      : result.mode === "keychain"
                        ? "已保存到系统钥匙串，并注入当前 Harness。"
                        : "已注入当前 Harness 会话（未落盘）。",
                  );
                  setKeychain(result.available);
                  setBusy(false);
                })
                .catch((err: unknown) => {
                  setError(err instanceof Error ? err.message : "保存失败");
                  setBusy(false);
                });
            }}
          >
            <label>
              Cursor API Key
              <input
                type="password"
                autoComplete="off"
                placeholder={configured ? "已配置（留空并保存可清除）" : "可选"}
                value={cursorKey}
                onChange={(e) => setCursorKey(e.target.value)}
              />
            </label>
            <p className="form-hint">{storageHint}</p>
            {configured && (
              <p className="form-hint">状态：Cursor 密钥已配置（不回显明文）。</p>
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
      </div>
    </div>
  );
}
