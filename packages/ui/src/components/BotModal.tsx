import type { EngineId, ProbeResult } from "@botmaestro/protocol";
import { useEffect, useState } from "react";
import { engineLabel } from "../api.js";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import type { BotDraft } from "../hooks/useWorkspace.js";
import {
  engineStatusLabel,
  engineUnavailableHint,
  findEngineProbe,
} from "../util/engines.js";

const ENGINES: EngineId[] = ["cursor", "codex", "codebuddy"];

type Props = {
  open: boolean;
  engines: ProbeResult[];
  onClose: () => void;
  onSave: (draft: BotDraft) => Promise<void>;
};

export function BotModal({ open, engines, onClose, onSave }: Props) {
  const [name, setName] = useState("新助手");
  const [engine, setEngine] = useState<EngineId>("codex");
  const [model, setModel] = useState("auto");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("新助手");
    setEngine("codex");
    setModel("auto");
    setPrompt("");
    setBusy(false);
  }, [open]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  const probe = findEngineProbe(engines, engine);
  const hint = engineUnavailableHint(probe, engine);

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel">
        <header className="modal-header">
          <h2>新建 Bot</h2>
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
            void onSave({ name, engine, model, prompt })
              .then(onClose)
              .catch(() => setBusy(false));
          }}
        >
          <label className="field">
            <span className="field-label">名称</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="field">
            <span className="field-label">引擎</span>
            <div className="form-engines">
              {ENGINES.map((id) => {
                const p = findEngineProbe(engines, id);
                const unavailable = p ? !p.installed : false;
                return (
                  <label key={id} className={unavailable ? "warn" : ""}>
                    <input
                      type="radio"
                      name="engine"
                      value={id}
                      checked={engine === id}
                      onChange={() => setEngine(id)}
                    />
                    <span>
                      {engineLabel(id)}
                      <em>{engineStatusLabel(p)}</em>
                    </span>
                  </label>
                );
              })}
            </div>
            {hint && <p className="field-warn">{hint}</p>}
          </div>
          <label className="field">
            <span className="field-label">模型</span>
            <input value={model} onChange={(e) => setModel(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">系统指令</span>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <div className="modal-actions">
            <button type="submit" disabled={busy || !name.trim()}>
              {busy ? "创建中…" : "创建并加入当前频道"}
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
