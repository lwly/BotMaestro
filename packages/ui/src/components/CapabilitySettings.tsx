import { useEffect, useState } from "react";
import type { McpServer, McpTransport, SkillRecord } from "@botmaestro/protocol";
import {
  createMcpServer,
  createSkill,
  deleteMcpServer,
  deleteSkill,
  fetchMcpServers,
  fetchSkills,
} from "../api.js";
import { canPickDirectory, pickDirectory } from "../util/desktop.js";

export function SkillSettings() {
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchSkills()
      .then((list) => {
        if (alive) setSkills(list);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : "加载技能失败");
      });
    return () => {
      alive = false;
    };
  }, []);

  async function add() {
    const value = path.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      const skill = await createSkill(value);
      setSkills((list) => {
        const rest = list.filter((item) => item.id !== skill.id);
        return [...rest, skill];
      });
      setPath("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加技能失败");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await deleteSkill(id);
      setSkills((list) => list.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除技能失败");
    }
  }

  return (
    <section className="settings-section" aria-labelledby="settings-skills">
      <div className="settings-section-head">
        <h3 id="settings-skills">技能</h3>
      </div>
      <p className="form-hint">
        填写含 SKILL.md 的目录。Bot 勾选后，正文会写进该 Bot 的提示词。不复制文件，改原文件下次对话即生效。
      </p>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">技能目录</span>
          <input
            value={path}
            placeholder="/path/to/skill"
            onChange={(e) => setPath(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          {canPickDirectory() && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                void pickDirectory().then((dir) => {
                  if (dir) setPath(dir);
                });
              }}
            >
              选择目录
            </button>
          )}
          <button type="button" disabled={busy || !path.trim()} onClick={() => void add()}>
            {busy ? "添加中…" : "添加"}
          </button>
        </div>
        {error && <p className="form-error">{error}</p>}
      </div>
      <ul className="manage-list">
        {skills.map((skill) => (
          <li key={skill.id}>
            <div className="manage-item-main">
              <span className="name">{skill.name}</span>
              <span className="sub">{skill.path}</span>
              {skill.description && <span className="preview">{skill.description}</span>}
            </div>
            <div className="manage-item-actions">
              <button type="button" className="danger small" onClick={() => void remove(skill.id)}>
                删除
              </button>
            </div>
          </li>
        ))}
        {skills.length === 0 && <li className="empty-hint">还没有技能。</li>}
      </ul>
    </section>
  );
}

export function McpSettings() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [envText, setEnvText] = useState("");
  const [url, setUrl] = useState("");
  const [bearerTokenEnv, setBearerTokenEnv] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchMcpServers()
      .then((list) => {
        if (alive) setServers(list);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : "加载 MCP 失败");
      });
    return () => {
      alive = false;
    };
  }, []);

  async function add() {
    if (busy || !id.trim() || !name.trim()) return;
    setBusy(true);
    setError(null);
    const server: McpServer = {
      id: id.trim(),
      name: name.trim(),
      transport,
      ...(transport === "stdio"
        ? {
            command: command.trim(),
            args: splitLines(argsText),
            env: parseEnv(envText),
          }
        : {
            url: url.trim(),
            bearerTokenEnv: bearerTokenEnv.trim() || undefined,
          }),
    };
    try {
      const created = await createMcpServer(server);
      setServers((list) => [...list, created]);
      setId("");
      setName("");
      setCommand("");
      setArgsText("");
      setEnvText("");
      setUrl("");
      setBearerTokenEnv("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加 MCP 失败");
    } finally {
      setBusy(false);
    }
  }

  async function remove(serverId: string) {
    setError(null);
    try {
      await deleteMcpServer(serverId);
      setServers((list) => list.filter((item) => item.id !== serverId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除 MCP 失败");
    }
  }

  return (
    <section className="settings-section" aria-labelledby="settings-mcp">
      <div className="settings-section-head">
        <h3 id="settings-mcp">MCP</h3>
      </div>
      <p className="form-hint">
        只在 Cursor、Codex、CodeBuddy 的这一轮调用里带上，不改它们自己的全局配置。环境变量值留在本机，不会进手机中转。DeepSeek 不会调用这些服务器。
      </p>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">id</span>
          <input
            value={id}
            placeholder="github"
            onChange={(e) => setId(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">名称</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span className="field-label">传输</span>
          <div className="form-engines">
            <label>
              <input
                type="radio"
                name="mcp-transport"
                checked={transport === "stdio"}
                onChange={() => setTransport("stdio")}
              />
              <span>stdio</span>
            </label>
            <label>
              <input
                type="radio"
                name="mcp-transport"
                checked={transport === "http"}
                onChange={() => setTransport("http")}
              />
              <span>http</span>
            </label>
          </div>
        </div>
        {transport === "stdio" ? (
          <>
            <label className="field">
              <span className="field-label">命令</span>
              <input
                value={command}
                placeholder="npx"
                onChange={(e) => setCommand(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">参数（一行一个）</span>
              <textarea
                rows={3}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">环境变量（KEY=VALUE，一行一个）</span>
              <textarea
                rows={3}
                value={envText}
                onChange={(e) => setEnvText(e.target.value)}
              />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span className="field-label">URL</span>
              <input
                value={url}
                placeholder="https://example.com/mcp"
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Bearer 环境变量名</span>
              <input
                value={bearerTokenEnv}
                placeholder="MCP_TOKEN"
                onChange={(e) => setBearerTokenEnv(e.target.value)}
              />
            </label>
          </>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button
            type="button"
            disabled={busy || !id.trim() || !name.trim()}
            onClick={() => void add()}
          >
            {busy ? "添加中…" : "添加"}
          </button>
        </div>
      </div>
      <ul className="manage-list">
        {servers.map((server) => (
          <li key={server.id}>
            <div className="manage-item-main">
              <span className="name">{server.name}</span>
              <span className="sub">
                {server.id} · {server.transport}
                {server.command ? ` · ${server.command}` : ""}
                {server.url ? ` · ${server.url}` : ""}
              </span>
            </div>
            <div className="manage-item-actions">
              <button
                type="button"
                className="danger small"
                onClick={() => void remove(server.id)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
        {servers.length === 0 && <li className="empty-hint">还没有 MCP 服务器。</li>}
      </ul>
    </section>
  );
}

function splitLines(text: string): string[] | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : undefined;
}

function parseEnv(text: string): Record<string, string> | undefined {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1);
  }
  return Object.keys(env).length > 0 ? env : undefined;
}
