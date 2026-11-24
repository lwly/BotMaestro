import { useEffect, useState } from "react";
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

  useEffect(() => {
    if (!open) return;
    setCursorKey("");
    setMessage(null);
    setError(null);
    setBusy(false);
    void loadEngineSecretsStatus()
      .then(({ engineSecrets, desktopKeychain }) => {
        setConfigured(Boolean(engineSecrets.cursor));
        setKeychain(desktopKeychain);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "加载设置失败");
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
          <h2>设置 · 引擎密钥</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>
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
      </div>
    </div>
  );
}
