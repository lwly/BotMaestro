import type { SessionCreate, TargetType } from "@botmaestro/protocol";
import { useEffect, useMemo, useState } from "react";
import { engineLabel } from "../api.js";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import type { BotMeta, TeamMeta } from "@botmaestro/protocol";

type Props = {
  open: boolean;
  /** 全局可选：不按项目过滤（v0.6 阵容概念取消）。 */
  bots: BotMeta[];
  teams: TeamMeta[];
  onClose: () => void;
  onCreate: (input: SessionCreate) => Promise<void>;
  /** 空态回链（V7 P1-2）：Bot 空态 → 新建 Bot；小队空态 → 新建小队（无 Bot 时禁用）。 */
  onCreateBot: () => void;
  onCreateTeam: () => void;
};

/** 新建会话弹窗：Bot/小队二选一 Tab + 搜索框 + 可选会话名 + 空态回链。 */
export function SessionCreateModal({
  open,
  bots,
  teams,
  onClose,
  onCreate,
  onCreateBot,
  onCreateTeam,
}: Props) {
  const [tab, setTab] = useState<TargetType>("bot");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const options: { id: string; label: string; sub: string }[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (tab === "bot") {
      return bots
        .filter((b) => !q || b.name.toLowerCase().includes(q))
        .map((b) => ({
          id: b.id,
          label: b.name,
          sub: `${engineLabel(b.engine)}${b.model ? ` · ${b.model}` : ""}`,
        }));
    }
    return teams
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .map((t) => ({ id: t.id, label: t.name, sub: `队长 ${t.captainBotId}` }));
  }, [bots, teams, tab, query]);

  useEffect(() => {
    if (!open) return;
    setTab("bot");
    setQuery("");
    setName("");
    setBusy(false);
  }, [open]);

  // Tab/搜索变化后保持一个有效选中项（缺省取第一个）
  useEffect(() => {
    if (options.length === 0) {
      setSelectedId("");
    } else if (!options.some((o) => o.id === selectedId)) {
      setSelectedId(options[0].id);
    }
  }, [options, selectedId]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  const emptyHint =
    tab === "bot"
      ? "还没有 Bot，先创建一个再开始对话。"
      : bots.length === 0
        ? "创建小队需要至少一个 Bot。"
        : "还没有小队，先创建一个小队协同多个 Bot。";

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel">
        <header className="modal-header">
          <h2>新建会话</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            if (!selectedId || busy) return;
            setBusy(true);
            void onCreate({
              targetType: tab,
              targetId: selectedId,
              ...(name.trim() ? { name: name.trim() } : {}),
            })
              .then(onClose)
              .catch(() => setBusy(false));
          }}
        >
          <div className="manage-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "bot"}
              className={tab === "bot" ? "active" : ""}
              onClick={() => setTab("bot")}
            >
              Bot
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "team"}
              className={tab === "team" ? "active" : ""}
              onClick={() => setTab("team")}
            >
              小队
            </button>
          </div>
          <label className="field">
            <span className="field-label">搜索</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tab === "bot" ? "按 Bot 名称过滤…" : "按小队名称过滤…"}
            />
          </label>
          <div className="field">
            <span className="field-label">选择对象</span>
            <div className="target-picker" role="listbox">
              {options.length === 0 ? (
                <div className="emptystate">
                  <p>{emptyHint}</p>
                  <div className="emptystate-actions">
                    {tab === "bot" ? (
                      <button type="button" onClick={onCreateBot}>
                        ＋ 新建 Bot
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={bots.length === 0}
                        title={bots.length === 0 ? "小队需要队长 Bot，先新建一个 Bot" : undefined}
                        onClick={onCreateTeam}
                      >
                        ＋ 新建小队
                      </button>
                    )}
                  </div>
                  {tab === "team" && bots.length === 0 && (
                    <p className="emptystate-hint">小队需要队长 Bot，先新建一个 Bot。</p>
                  )}
                </div>
              ) : (
                options.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    role="option"
                    aria-selected={selectedId === o.id}
                    className={selectedId === o.id ? "active" : ""}
                    onClick={() => setSelectedId(o.id)}
                  >
                    <span className="name">{o.label}</span>
                    <span className="sub">{o.sub}</span>
                  </button>
                ))
              )}
            </div>
          </div>
          <label className="field">
            <span className="field-label">会话名称（可选）</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="缺省取对象名"
            />
          </label>
          <div className="modal-actions">
            <button type="submit" disabled={busy || !selectedId}>
              {busy ? "创建中…" : "创建会话"}
            </button>
            <button type="button" className="secondary" onClick={onClose}>
              取消
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
