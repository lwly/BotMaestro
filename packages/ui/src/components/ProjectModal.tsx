import type { Project } from "@botmaestro/protocol";
import { useEffect, useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import type { ProjectDraft } from "../hooks/useWorkspace.js";
import { canPickDirectory, pickDirectory } from "../util/desktop.js";

type Props = {
  open: boolean;
  mode: "create" | "edit";
  /** 编辑模式传入现有项目；新建为 null。 */
  project: Project | null;
  onClose: () => void;
  onSave: (draft: ProjectDraft) => Promise<void>;
};

/** 项目弹窗（原频道弹窗）：仅名称/项目指令/工作目录，阵容概念已取消。 */
export function ProjectModal({ open, mode, project, onClose, onSave }: Props) {
  const [name, setName] = useState("");
  const [sharedPrompt, setSharedPrompt] = useState("");
  const [cwd, setCwd] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === "edit" && project) {
      setName(project.name);
      setSharedPrompt(project.sharedPrompt ?? "");
      setCwd(project.cwd ?? "");
    } else {
      setName("");
      setSharedPrompt("");
      setCwd("");
    }
    setBusy(false);
  }, [open, mode, project]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel">
        <header className="modal-header">
          <h2>{mode === "edit" ? "编辑项目" : "新建项目"}</h2>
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
            void onSave({ name, sharedPrompt, cwd })
              .then(onClose)
              .catch(() => setBusy(false));
          }}
        >
          <label className="field">
            <span className="field-label">项目名称</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：电商后台"
            />
          </label>
          <label className="field">
            <span className="field-label">项目指令</span>
            <textarea
              rows={3}
              value={sharedPrompt}
              onChange={(e) => setSharedPrompt(e.target.value)}
              placeholder="会追加到项目内所有 Bot 的系统指令之后"
            />
          </label>
          <label className="field">
            <span className="field-label">工作目录</span>
            {canPickDirectory() ? (
              <div className="input-with-btn">
                <input
                  id="project-cwd-input"
                  value={cwd}
                  onChange={(e) => setCwd(e.target.value)}
                  placeholder="缺省时使用各 Bot 自身的工作目录"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => {
                    void pickDirectory().then((dir) => {
                      if (dir) setCwd(dir);
                    });
                  }}
                >
                  浏览…
                </button>
              </div>
            ) : (
              <input
                id="project-cwd-input"
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                placeholder="缺省时使用各 Bot 自身的工作目录"
                spellCheck={false}
              />
            )}
          </label>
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
