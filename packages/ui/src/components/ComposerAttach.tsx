import { useEffect, useRef, useState } from "react";
import type { McpServer, SkillRecord } from "@botmaestro/protocol";
import { fetchMcpServers, fetchSkills } from "../api.js";

function toggle(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

/** 输入框这一轮额外引入的技能和 MCP，与 Bot 上已勾选的合并。 */
export function ComposerAttach({
  disabled,
  allowMcp,
  skillIds,
  mcpServerIds,
  onSkillIds,
  onMcpServerIds,
}: {
  disabled: boolean;
  allowMcp: boolean;
  skillIds: string[];
  mcpServerIds: string[];
  onSkillIds: (ids: string[]) => void;
  onMcpServerIds: (ids: string[]) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    function closeOpen() {
      const root = rootRef.current;
      if (!root) return;
      for (const el of root.querySelectorAll<HTMLDetailsElement>("details[open]")) {
        el.open = false;
      }
    }
    function onPointerDown(event: PointerEvent) {
      const root = rootRef.current;
      if (!root || !(event.target instanceof Node) || root.contains(event.target)) return;
      closeOpen();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") closeOpen();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (!allowMcp && mcpServerIds.length > 0) onMcpServerIds([]);
  }, [allowMcp, mcpServerIds.length, onMcpServerIds]);

  async function load() {
    if (loaded) return;
    setLoadError(null);
    try {
      const [nextSkills, nextServers] = await Promise.all([
        fetchSkills(),
        fetchMcpServers(),
      ]);
      setSkills(nextSkills);
      setServers(nextServers);
      setLoaded(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "加载失败");
    }
  }

  const skillName = (id: string) => skills.find((skill) => skill.id === id)?.name ?? id;
  const serverName = (id: string) =>
    servers.find((server) => server.id === id)?.name ?? id;

  function onToggle(event: { currentTarget: HTMLDetailsElement }) {
    const current = event.currentTarget;
    if (!current.open) return;
    void load();
    const root = rootRef.current;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLDetailsElement>("details[open]")) {
      if (el !== current) el.open = false;
    }
  }

  function closeFrom(node: HTMLElement) {
    const menu = node.closest("details");
    if (menu) menu.open = false;
  }

  return (
    <div className="composer-attach" ref={rootRef}>
      <details className="composer-pick" onToggle={onToggle}>
        <summary
          className="tool-btn"
          onClick={(event) => {
            if (disabled) event.preventDefault();
          }}
        >
          技能{skillIds.length > 0 ? ` ${skillIds.length}` : ""}
        </summary>
        <div className="composer-pick-menu" role="group" aria-label="引入技能">
          {loadError ? <p className="form-hint">{loadError}</p> : null}
          {!loaded && !loadError ? <p className="form-hint">加载中…</p> : null}
          {loaded && skills.length === 0 ? (
            <p className="form-hint">还没有技能。到设置 → 技能里添加目录。</p>
          ) : (
            <div className="check-list">
              {skills.map((skill) => (
                <label key={skill.id} className="check-row">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={skillIds.includes(skill.id)}
                    onChange={(event) => {
                      onSkillIds(toggle(skillIds, skill.id));
                      closeFrom(event.currentTarget);
                    }}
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
      </details>
      {allowMcp ? (
        <details className="composer-pick" onToggle={onToggle}>
          <summary
            className="tool-btn"
            onClick={(event) => {
              if (disabled) event.preventDefault();
            }}
          >
            MCP{mcpServerIds.length > 0 ? ` ${mcpServerIds.length}` : ""}
          </summary>
          <div className="composer-pick-menu" role="group" aria-label="引入 MCP">
            {loadError ? <p className="form-hint">{loadError}</p> : null}
            {!loaded && !loadError ? <p className="form-hint">加载中…</p> : null}
            {loaded && servers.length === 0 ? (
              <p className="form-hint">还没有 MCP。到设置 → MCP 里添加服务器。</p>
            ) : (
              <div className="check-list">
                {servers.map((server) => (
                  <label key={server.id} className="check-row">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={mcpServerIds.includes(server.id)}
                      onChange={(event) => {
                      onMcpServerIds(toggle(mcpServerIds, server.id));
                      closeFrom(event.currentTarget);
                    }}
                    />
                    <span>
                      {server.name} · {server.transport}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </details>
      ) : null}
      {skillIds.map((id) => (
        <span key={`skill-${id}`} className="attach-chip">
          <span className="attach-chip-label">{skillName(id)}</span>
          <button
            type="button"
            aria-label={`移除技能 ${skillName(id)}`}
            disabled={disabled}
            onClick={() => onSkillIds(skillIds.filter((item) => item !== id))}
          >
            ✕
          </button>
        </span>
      ))}
      {allowMcp
        ? mcpServerIds.map((id) => (
            <span key={`mcp-${id}`} className="attach-chip">
              <span className="attach-chip-label">MCP {serverName(id)}</span>
              <button
                type="button"
                aria-label={`移除 MCP ${serverName(id)}`}
                disabled={disabled}
                onClick={() => onMcpServerIds(mcpServerIds.filter((item) => item !== id))}
              >
                ✕
              </button>
            </span>
          ))
        : null}
    </div>
  );
}
