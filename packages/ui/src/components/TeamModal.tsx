import type { BotMeta, TeamMeta } from "@botmaestro/protocol";
import { useEffect, useRef, useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import type { TeamDraft } from "../hooks/useWorkspace.js";

type Props = {
  open: boolean;
  bots: BotMeta[];
  /** 编辑模式传入现有小队；null/undefined 为新建。 */
  team?: TeamMeta | null;
  onClose: () => void;
  onSave: (draft: TeamDraft) => Promise<void>;
};

export function TeamModal({ open, bots, team, onClose, onSave }: Props) {
  const [name, setName] = useState("");
  const [captainBotId, setCaptainBotId] = useState("");
  const [memberBotIds, setMemberBotIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const editing = Boolean(team);
  // 用 ref 读 bots，避免列表引用变化在编辑期间重置表单
  const botsRef = useRef(bots);
  botsRef.current = bots;

  useEffect(() => {
    if (!open) return;
    if (team) {
      setName(team.name);
      setCaptainBotId(team.captainBotId);
      setMemberBotIds([...team.memberBotIds]);
    } else {
      const list = botsRef.current;
      setName("新小队");
      const first = list[0]?.id ?? "";
      setCaptainBotId(first);
      setMemberBotIds(list.slice(1, 2).map((b) => b.id));
    }
    setBusy(false);
  }, [open, team]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel">
        <header className="modal-header">
          <h2>{editing ? "编辑小队" : "新建小队"}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !captainBotId || busy) return;
            setBusy(true);
            void onSave({
              name,
              captainBotId,
              memberBotIds: memberBotIds.filter((id) => id !== captainBotId),
            })
              .then(onClose)
              .catch(() => setBusy(false));
          }}
        >
          <label className="field">
            <span className="field-label">小队名称</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：研发小队"
            />
          </label>
          <label className="field">
            <span className="field-label">队长 Bot</span>
            <select
              required
              value={captainBotId}
              onChange={(e) => setCaptainBotId(e.target.value)}
            >
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.engine}
                </option>
              ))}
            </select>
            <p className="hint">发给小队的任务由队长接收并协调成员。</p>
          </label>
          <div className="field">
            <span className="field-label">成员 Bot</span>
            <div className="check-list">
              {bots
                .filter((b) => b.id !== captainBotId)
                .map((b) => (
                  <label key={b.id} className="check-row">
                    <input
                      type="checkbox"
                      checked={memberBotIds.includes(b.id)}
                      onChange={() =>
                        setMemberBotIds((list) =>
                          list.includes(b.id)
                            ? list.filter((x) => x !== b.id)
                            : [...list, b.id],
                        )
                      }
                    />
                    <span>
                      {b.name}
                      <em>{b.engine}</em>
                    </span>
                  </label>
                ))}
              {bots.length < 2 && (
                <p className="hint">至少需要两个 Bot 才能组成小队。</p>
              )}
            </div>
          </div>
          <div className="modal-actions">
            <button
              type="submit"
              disabled={busy || !name.trim() || !captainBotId}
            >
              {busy
                ? editing
                  ? "保存中…"
                  : "创建中…"
                : editing
                  ? "保存修改"
                  : "创建并加入当前频道"}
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
