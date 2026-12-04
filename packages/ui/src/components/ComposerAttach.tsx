import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import type { McpServer, SkillRecord } from "@botmaestro/protocol";
import { fetchMcpServers, fetchSkills } from "../api.js";

export type ComposerSlash = {
  /** 返回 true 表示这一键已用于菜单，调用方不要再发送。 */
  onKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => boolean;
  onCaret: (index: number) => void;
};

type SlashItem = {
  kind: "skill" | "mcp";
  id: string;
  label: string;
  hint: string;
};

/** 光标前、作为独立词的 `/查询`。 */
function slashToken(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const end = Math.min(Math.max(caret, 0), text.length);
  const match = /(?:^|\s)\/([^\s]*)$/.exec(text.slice(0, end));
  if (!match || match[1] == null) return null;
  return { start: end - match[1].length - 1, query: match[1] };
}

function cutSlash(text: string, start: number, caret: number): { text: string; caret: number } {
  const left = text.slice(0, start).replace(/[^\S\n]+$/, "");
  const right = text.slice(caret).replace(/^[^\S\n]+/, "");
  const gap = left && right ? " " : "";
  return { text: left + gap + right, caret: left.length + gap.length };
}

/** 输入框里用 / 引入这一轮的技能和 MCP，与 Bot 上已勾选的合并。 */
export function ComposerAttach({
  slashRef,
  inputRef,
  disabled,
  allowMcp,
  draft,
  onDraft,
  skillIds,
  mcpServerIds,
  onSkillIds,
  onMcpServerIds,
}: {
  slashRef: RefObject<ComposerSlash | null>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  allowMcp: boolean;
  draft: string;
  onDraft: (value: string) => void;
  skillIds: string[];
  mcpServerIds: string[];
  onSkillIds: (ids: string[]) => void;
  onMcpServerIds: (ids: string[]) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const token = slashToken(draft, caret);
  const tokenStart = token?.start ?? null;
  const menuOpen = !disabled && token != null && dismissedAt !== token.start;
  const query = token?.query ?? "";
  const [seenQuery, setSeenQuery] = useState(query);
  if (query !== seenQuery) {
    setSeenQuery(query);
    setActive(0);
  }

  useEffect(() => {
    if (tokenStart == null) setDismissedAt(null);
  }, [tokenStart]);

  useEffect(() => {
    if (!allowMcp && mcpServerIds.length > 0) onMcpServerIds([]);
  }, [allowMcp, mcpServerIds.length, onMcpServerIds]);

  useEffect(() => {
    if (!menuOpen || loaded) return;
    let cancel = false;
    setLoadError(null);
    void Promise.all([fetchSkills(), fetchMcpServers()])
      .then(([nextSkills, nextServers]) => {
        if (cancel) return;
        setSkills(nextSkills);
        setServers(nextServers);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setLoadError(err instanceof Error ? err.message : "加载失败");
      });
    return () => {
      cancel = true;
    };
  }, [menuOpen, loaded]);

  useEffect(() => {
    const pos = pendingCaret.current;
    if (pos == null) return;
    pendingCaret.current = null;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(pos, pos);
  }, [draft, inputRef]);

  const items = useMemo(() => {
    const q = query.toLowerCase();
    const hit = (name: string, id: string) =>
      !q || name.toLowerCase().includes(q) || id.toLowerCase().includes(q);
    const list: SlashItem[] = [];
    for (const skill of skills) {
      if (skillIds.includes(skill.id) || !hit(skill.name, skill.id)) continue;
      list.push({
        kind: "skill",
        id: skill.id,
        label: skill.name,
        hint: skill.description,
      });
    }
    if (allowMcp) {
      for (const server of servers) {
        if (mcpServerIds.includes(server.id) || !hit(server.name, server.id)) continue;
        list.push({
          kind: "mcp",
          id: server.id,
          label: server.name,
          hint: server.transport,
        });
      }
    }
    return list;
  }, [allowMcp, mcpServerIds, query, servers, skillIds, skills]);

  const index = items.length === 0 ? 0 : Math.min(active, items.length - 1);

  useEffect(() => {
    if (!menuOpen || items.length === 0) return;
    document.getElementById(`composer-slash-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [menuOpen, index, items.length]);

  function choose(item: SlashItem) {
    if (!token) return;
    const next = cutSlash(draft, token.start, Math.min(caret, draft.length));
    if (item.kind === "skill") {
      if (!skillIds.includes(item.id)) onSkillIds([...skillIds, item.id]);
    } else if (!mcpServerIds.includes(item.id)) {
      onMcpServerIds([...mcpServerIds, item.id]);
    }
    pendingCaret.current = next.caret;
    setCaret(next.caret);
    onDraft(next.text);
  }

  const handlerRef = useRef(slashRef.current?.onKeyDown);
  handlerRef.current = (event) => {
    if (!menuOpen || event.nativeEvent.isComposing || !token) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      // slash 面板是 Esc 分层的第一层：拦截后不再传给弹窗层监听
      event.stopPropagation();
      setDismissedAt(token.start);
      return true;
    }
    if (event.key === "ArrowDown" && items.length > 0) {
      event.preventDefault();
      setActive((i) => (i + 1) % items.length);
      return true;
    }
    if (event.key === "ArrowUp" && items.length > 0) {
      event.preventDefault();
      setActive((i) => (i - 1 + items.length) % items.length);
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      if (!loaded) {
        event.preventDefault();
        return true;
      }
      const item = items[index];
      if (!item) return false;
      event.preventDefault();
      choose(item);
      return true;
    }
    if (event.key === "Tab" && items[index]) {
      event.preventDefault();
      choose(items[index]);
      return true;
    }
    return false;
  };

  useEffect(() => {
    const api: ComposerSlash = {
      onKeyDown: (event) => handlerRef.current?.(event) ?? false,
      onCaret: setCaret,
    };
    slashRef.current = api;
    return () => {
      if (slashRef.current === api) slashRef.current = null;
    };
  }, [slashRef]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target)) return;
      if (inputRef.current?.contains(target)) return;
      setDismissedAt(tokenStart);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen, tokenStart, inputRef]);

  const skillName = (id: string) => skills.find((skill) => skill.id === id)?.name ?? id;
  const serverName = (id: string) => servers.find((server) => server.id === id)?.name ?? id;
  const hasChips = skillIds.length > 0 || (allowMcp && mcpServerIds.length > 0);
  const catalogEmpty =
    loaded && skills.length === 0 && (!allowMcp || servers.length === 0);

  return (
    <>
      {menuOpen ? (
        <div
          className="composer-slash"
          ref={menuRef}
          role="listbox"
          aria-label="引入技能或 MCP"
        >
          <div className="sp-title">↑↓ 选择 · Enter 确认 · Esc 关闭</div>
          {items.length === 0 ? (
            <p className="form-hint">
              {loadError
                ? loadError
                : !loaded
                  ? "加载中…"
                  : catalogEmpty
                    ? allowMcp
                      ? "还没有技能或 MCP。到设置里添加。"
                      : "还没有技能。到设置里添加。"
                    : query
                      ? "没有匹配"
                      : "都已引入"}
            </p>
          ) : (
            items.map((item, i) => (
              <button
                key={`${item.kind}-${item.id}`}
                id={`composer-slash-${i}`}
                type="button"
                role="option"
                aria-selected={i === index}
                className={i === index ? "active" : ""}
                title={item.hint || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(item)}
              >
                <span className={`slash-kind ${item.kind}`}>
                  {item.kind === "skill" ? "技能" : "MCP"}
                </span>
                <span className="composer-slash-name">{item.label}</span>
                {item.hint ? <span className="sp-desc">{item.hint}</span> : null}
              </button>
            ))
          )}
        </div>
      ) : null}
      {hasChips ? (
        <div className="composer-attach">
          {skillIds.map((id) => (
            <span key={`skill-${id}`} className="attach-chip">
              <span className="attach-chip-label">技能 {skillName(id)}</span>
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
                <span key={`mcp-${id}`} className="attach-chip mcp">
                  <span className="attach-chip-label">MCP {serverName(id)}</span>
                  <button
                    type="button"
                    aria-label={`移除 MCP ${serverName(id)}`}
                    disabled={disabled}
                    onClick={() =>
                      onMcpServerIds(mcpServerIds.filter((item) => item !== id))
                    }
                  >
                    ✕
                  </button>
                </span>
              ))
            : null}
          <span className="chip-note">仅本轮生效</span>
        </div>
      ) : null}
    </>
  );
}
