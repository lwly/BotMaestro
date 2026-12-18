import type {
  BotMeta,
  EngineId,
  McpServer,
  ModelCatalog,
  ProbeResult,
  SkillRecord,
} from "@botmaestro/protocol";
import { useEffect, useRef, useState } from "react";
import { engineLabel, fetchEngineModels, fetchMcpServers, fetchSkills } from "../api.js";
import { useDialogEscape } from "../hooks/useDialogEscape.js";
import type { BotDraft } from "../hooks/useWorkspace.js";
import {
  engineStatusLabel,
  engineUnavailableHint,
  findEngineProbe,
} from "../util/engines.js";

const ENGINES: EngineId[] = ["cursor", "codex", "codebuddy", "deepseek", "devin", "claude", "opencode", "kiro", "copilot", "qoder", "qodercn", "grok", "gemini"];

function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

type Props = {
  open: boolean;
  engines: ProbeResult[];
  /** 编辑模式传入现有 Bot；null/undefined 为新建。 */
  bot?: BotMeta | null;
  onClose: () => void;
  onSave: (draft: BotDraft) => Promise<void>;
};

export function BotModal({ open, engines, bot, onClose, onSave }: Props) {
  const [name, setName] = useState("新助手");
  const [engine, setEngine] = useState<EngineId>("codex");
  const [model, setModel] = useState("auto");
  const [prompt, setPrompt] = useState("");
  const [skillIds, setSkillIds] = useState<string[]>([]);
  const [mcpServerIds, setMcpServerIds] = useState<string[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const editing = Boolean(bot);
  const skipNextModelReset = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (bot) {
      setName(bot.name);
      setEngine(bot.engine);
      setModel(bot.model ?? "auto");
      setPrompt(bot.prompt ?? "");
      setSkillIds(bot.skillIds ?? []);
      setMcpServerIds(bot.mcpServerIds ?? []);
      skipNextModelReset.current = true;
    } else {
      setName("新助手");
      setEngine("codex");
      setModel("auto");
      setPrompt("");
      setSkillIds([]);
      setMcpServerIds([]);
    }
    setBusy(false);
  }, [open, bot]);

  // 引擎切换时拉取该引擎支持的模型列表；失败或引擎不支持则退回手动输入。
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setCatalog(null);
    setModelsLoading(true);
    if (!skipNextModelReset.current) {
      setModel("auto");
    }
    skipNextModelReset.current = false;
    fetchEngineModels(engine)
      .then((cat) => {
        if (alive) setCatalog(cat);
      })
      .catch(() => {
        if (alive) setCatalog(null);
      })
      .finally(() => {
        if (alive) setModelsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, engine]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetchSkills()
      .then((list) => {
        if (alive) setSkills(list);
      })
      .catch(() => {
        if (alive) setSkills([]);
      });
    fetchMcpServers()
      .then((list) => {
        if (alive) setMcpServers(list);
      })
      .catch(() => {
        if (alive) setMcpServers([]);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useDialogEscape(open, onClose);

  if (!open) return null;

  const probe = findEngineProbe(engines, engine);
  const hint = engineUnavailableHint(probe, engine);
  const catalogModels = catalog?.models ?? null;
  const hasModelList = Array.isArray(catalogModels) && catalogModels.length > 0;

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <button type="button" className="modal-backdrop" aria-label="关闭" onClick={onClose} />
      <div className="modal-panel">
        <header className="modal-header">
          <h2>{editing ? "编辑 Bot" : "新建 Bot"}</h2>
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
              engine,
              model,
              prompt,
              skillIds,
              mcpServerIds: engine === "deepseek" || engine === "devin" || engine === "opencode" || engine === "kiro" || engine === "grok" || engine === "gemini" ? [] : mcpServerIds,
            })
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
            {hasModelList ? (
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
              >
                <option value="auto">自动（引擎默认）</option>
                {catalogModels!.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input value={model} onChange={(e) => setModel(e.target.value)} />
            )}
            {modelsLoading ? (
              <p className="form-hint">正在获取模型列表…</p>
            ) : hasModelList ? null : catalog?.detail ? (
              <p className="form-hint">{catalog.detail}</p>
            ) : null}
          </label>
          <label className="field">
            <span className="field-label">系统指令</span>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <div className="field">
            <span className="field-label">技能</span>
            {skills.length === 0 ? (
              <p className="form-hint">还没有技能。到设置 → 技能里添加目录。</p>
            ) : (
              <div className="check-list">
                {skills.map((skill) => (
                  <label key={skill.id} className="check-row">
                    <input
                      type="checkbox"
                      checked={skillIds.includes(skill.id)}
                      onChange={() => setSkillIds((ids) => toggleId(ids, skill.id))}
                    />
                    <span>
                      {skill.name}
                      {skill.description ? ` · ${skill.description}` : ""}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
          {engine === "deepseek" || engine === "devin" || engine === "opencode" || engine === "kiro" || engine === "grok" || engine === "gemini" ? (
            <p className="form-hint">该引擎这一轮不注入 BotMaestro MCP，只使用上面勾选的技能正文。</p>
          ) : (
            <div className="field">
              <span className="field-label">MCP</span>
              {mcpServers.length === 0 ? (
                <p className="form-hint">还没有 MCP。到设置 → MCP 里添加服务器。</p>
              ) : (
                <div className="check-list">
                  {mcpServers.map((server) => (
                    <label key={server.id} className="check-row">
                      <input
                        type="checkbox"
                        checked={mcpServerIds.includes(server.id)}
                        onChange={() =>
                          setMcpServerIds((ids) => toggleId(ids, server.id))
                        }
                      />
                      <span>
                        {server.name} · {server.transport}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="modal-actions">
            <button type="submit" disabled={busy || !name.trim()}>
              {busy
                ? editing
                  ? "保存中…"
                  : "创建中…"
                : editing
                  ? "保存修改"
                  : "创建 Bot"}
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
