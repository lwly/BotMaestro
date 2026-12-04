import { useEffect, useState } from "react";
import type { ProbeResult } from "@botmaestro/protocol";
import {
  createEngineAccount,
  fetchEngineAccounts,
  loginEngineAccount,
  removeEngineAccount,
  type EngineAccountMeta,
  type EngineAccountsInfo,
} from "../api.js";
import { ConfirmDialog } from "./ConfirmDialog.js";

type Props = { engines: ProbeResult[] };

/**
 * 引擎多账号管理（M2-5）。只对 capabilities.accounts 为真的引擎展示
 * （能力声明来自 /engines/status 的 ProbeResult.capabilities，不做引擎名分支）。
 */
export function AgentAccountsSection({ engines }: Props) {
  const supported = engines.filter((e) => e.capabilities?.accounts === true);
  const [engineId, setEngineId] = useState<string | null>(supported[0]?.engine ?? null);
  const [info, setInfo] = useState<EngineAccountsInfo | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // 删除账号的二次确认（V7 P1-11：替代原生 window.confirm）
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; label: string } | null>(null);

  const reload = (engine: string): void => {
    void fetchEngineAccounts(engine)
      .then(setInfo)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "加载账号失败"));
  };

  useEffect(() => {
    if (engineId) reload(engineId);
  }, [engineId]);

  if (supported.length === 0) {
    return (
      <section className="settings-section">
        <div className="settings-section-head">
          <h3>多账号</h3>
        </div>
        <p className="form-hint">当前引擎均未启用多配置目录账号。</p>
      </section>
    );
  }

  const create = (): void => {
    if (!engineId || !label.trim() || busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    void createEngineAccount(engineId, label.trim())
      .then((meta: EngineAccountMeta) => {
        setMessage(`已创建账号「${meta.label}」，登录凭据在该账号目录内单独保存`);
        setLabel("");
        reload(engineId);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "创建账号失败"))
      .finally(() => setBusy(false));
  };

  const login = (accountId: string): void => {
    if (!engineId || busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    void loginEngineAccount(engineId, accountId)
      .then(() => {
        setMessage("已发起登录（按 CLI 提示完成），状态几秒后在引擎状态里刷新");
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "发起登录失败"))
      .finally(() => setBusy(false));
  };

  const remove = (accountId: string): void => {
    if (!engineId || busy) return;
    setBusy(true);
    setError(null);
    void removeEngineAccount(engineId, accountId)
      .then(() => reload(engineId))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "删除账号失败"))
      .finally(() => setBusy(false));
  };

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h3>多账号</h3>
      </div>
      <p className="form-hint">
        共享会话历史（软链），登录凭据按账号目录隔离；本机默认账号不在此列、不注入任何变量。
      </p>
      {supported.length > 1 && (
        <div className="form-grid">
          <label className="field">
            <span className="field-label">引擎</span>
            <select value={engineId ?? ""} onChange={(e) => setEngineId(e.target.value)}>
              {supported.map((e) => (
                <option key={e.engine} value={e.engine}>
                  {e.engine}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="form-grid">
        {info?.accounts.map((account) => (
          <div key={account.id} className="pairing-box" style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <span>
              <strong>{account.label}</strong>
              <code> {account.id}</code>
            </span>
            <span style={{ flex: 1 }} />
            <button type="button" className="secondary" disabled={busy} onClick={() => login(account.id)}>
              登录
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmRemove({ id: account.id, label: account.label })}>
              删除
            </button>
          </div>
        ))}
        {info && info.accounts.length === 0 && (
          <p className="form-hint">还没有多账号；默认账号始终可用。</p>
        )}
        <label className="field">
          <span className="field-label">新账号名称</span>
          <input
            type="text"
            placeholder="如：工作号"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            disabled={busy}
          />
        </label>
        <div className="modal-actions">
          <button type="button" disabled={busy || !label.trim()} onClick={create}>
            {busy ? "处理中…" : "新建账号"}
          </button>
        </div>
        {message && <p className="form-ok">{message}</p>}
        {error && <p className="form-error">{error}</p>}
        {info?.defaultDir && (
          <p className="form-hint">
            默认账号目录：<code>{info.defaultDir}</code>
          </p>
        )}
      </div>
      <ConfirmDialog
        open={confirmRemove !== null}
        title="删除账号"
        message={
          confirmRemove
            ? `确定删除账号「${confirmRemove.label}」（${confirmRemove.id}）？\n其目录内凭据将一并删除，此操作不可恢复。`
            : ""
        }
        confirmLabel="删除"
        busy={busy}
        onClose={() => setConfirmRemove(null)}
        onConfirm={() => {
          const target = confirmRemove;
          setConfirmRemove(null);
          if (target) remove(target.id);
        }}
      />
    </section>
  );
}
