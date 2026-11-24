import type { BotMeta, Channel, TeamMeta } from "@botmaestro/protocol";
import { useEffect, useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import type { ChannelDraft } from "../hooks/useWorkspace.js";

type Props = {
  open: boolean;
  mode: "create" | "edit";
  channel: Channel | null;
  allBots: BotMeta[];
  allTeams: TeamMeta[];
  onClose: () => void;
  onSave: (draft: ChannelDraft) => Promise<void>;
};

export function ChannelModal({
  open,
  mode,
  channel,
  allBots,
  allTeams,
  onClose,
  onSave,
}: Props) {
  const [name, setName] = useState("");
  const [sharedPrompt, setSharedPrompt] = useState("");
  const [cwd, setCwd] = useState("");
  const [botIds, setBotIds] = useState<string[]>([]);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === "edit" && channel) {
      setName(channel.name);
      setSharedPrompt(channel.sharedPrompt ?? "");
      setCwd(channel.cwd ?? "");
      setBotIds([...channel.botIds]);
      setTeamIds([...channel.teamIds]);
    } else {
      setName("");
      setSharedPrompt("");
      setCwd("");
      setBotIds([]);
      setTeamIds([]);
    }
    setBusy(false);
  }, [open, mode, channel]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  const toggle = (list: string[], id: string, set: (v: string[]) => void) => {
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel">
        <header className="modal-header">
          <h2>{mode === "edit" ? "管理频道" : "新建频道"}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </header>
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || busy) return;
            setBusy(true);
            void onSave({
              name,
              sharedPrompt,
              cwd,
              botIds,
              teamIds,
            })
              .then(onClose)
              .catch(() => setBusy(false));
          }}
        >
          <label className="field">
            <span className="field-label">频道名称</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：工作"
            />
          </label>
          <label className="field">
            <span className="field-label">频道共享指令</span>
            <textarea
              rows={3}
              value={sharedPrompt}
              onChange={(e) => setSharedPrompt(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">频道工作目录</span>
            <input value={cwd} onChange={(e) => setCwd(e.target.value)} />
          </label>
          <div className="field">
            <span className="field-label">小队阵容</span>
            <div className="check-list">
              {allTeams.length === 0 && (
                <p className="hint">暂无小队，可先新建小队</p>
              )}
              {allTeams.map((t) => (
                <label key={t.id} className="check-row">
                  <input
                    type="checkbox"
                    checked={teamIds.includes(t.id)}
                    onChange={() => toggle(teamIds, t.id, setTeamIds)}
                  />
                  <span>{t.name}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">Bot 阵容</span>
            <div className="check-list">
              {allBots.length === 0 && (
                <p className="hint">暂无 Bot，可先新建 Bot</p>
              )}
              {allBots.map((b) => (
                <label key={b.id} className="check-row">
                  <input
                    type="checkbox"
                    checked={botIds.includes(b.id)}
                    onChange={() => toggle(botIds, b.id, setBotIds)}
                  />
                  <span>
                    {b.name}
                    <em>{b.engine}</em>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="modal-actions">
            <button type="submit" disabled={busy || !name.trim()}>
              {busy ? "保存中…" : "保存"}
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
