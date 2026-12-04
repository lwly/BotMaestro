const KEY = "botmaestro_prototype_v5";

const seed = () => ({
  version: 5,
  view: "desktop",
  theme: "dark",
  activeProjectId: "work",
  activeSessionId: "sess-work-eng",
  expanded: { work: true, personal: false },
  archivedOpen: {},
  sidebarCollapsed: false,
  ctxOpen: false,
  detailOpen: false,
  sessionSettingsOpen: false,
  modal: null,
  settingsTab: "account",
  menu: null,
  loggedIn: false,
  email: "",
  mobileTab: "sessions",
  mobileScreen: "tabs",
  paired: true,
  pairingShown: false,
  draft: "",
  slashQuery: null,
  turnSkills: [],
  turnMcps: [],
  imageChip: false,
  sessionTab: "bot",
  sessionQuery: "",
  botDraft: null,
  copiedId: "",
  busy: false,
  notice: "",
  projects: [
    { id: "work", name: "工作", sharedPrompt: "本项目用于 bot 项目研发。", cwd: "~/work/project/bot" },
    { id: "personal", name: "个人", sharedPrompt: "学习与实验。", cwd: "~/notes" },
  ],
  skills: [
    { id: "skill-review", name: "代码评审", description: "只读列出风险", path: "~/skills/review" },
  ],
  mcps: [
    { id: "github", name: "GitHub", transport: "stdio" },
  ],
  bots: [
    { id: "eng", name: "工程助手", engine: "Codex", model: "auto", prompt: "你是本项目的工程助手。", skillIds: ["skill-review"], mcpServerIds: ["github"] },
    { id: "review", name: "代码评审", engine: "Codex", model: "auto", prompt: "侧重只读分析与风险列表。", skillIds: [], mcpServerIds: [] },
  ],
  teams: [{ id: "squad-dev", name: "研发小队", captainBotId: "eng", memberBotIds: ["review"] }],
  sessions: [
    { id: "sess-work-eng", projectId: "work", targetType: "bot", targetId: "eng", name: "工程助手", pinned: true, archived: false },
    { id: "sess-work-review", projectId: "work", targetType: "bot", targetId: "review", name: "代码评审", pinned: false, archived: false },
    { id: "sess-work-squad", projectId: "work", targetType: "team", targetId: "squad-dev", name: "研发小队", pinned: false, archived: false },
    { id: "sess-personal-eng", projectId: "personal", targetType: "bot", targetId: "eng", name: "工程助手", pinned: false, archived: false },
  ],
  messages: {
    "sess-work-eng": [
      { id: "u1", role: "user", text: "帮我看一下健康检查怎么暴露。" },
      { id: "a1", role: "assistant", name: "工程助手", text: "Harness 在 127.0.0.1:8799 提供 GET /health。桌面和 Web 共用这一条。", steps: ["读取 GET /health"], ts: "11:42" },
    ],
    "sess-work-review": [],
    "sess-work-squad": [
      { id: "u2", role: "user", text: "给小队一个任务：核对审批卡片文案。" },
      { id: "a2", role: "assistant", name: "工程助手 · 队长", text: "我来拆。评审看按钮，我汇总差异。" },
      { id: "m2", role: "member", memberBotId: "review", name: "代码评审", text: "桌面是允许一次 / 允许目录 / 拒绝。手机只有允许一次和拒绝。", ts: "11:48" },
      { id: "ap1", kind: "approval", summary: "mock: 写入 docs/PRD.md", state: "pending" },
    ],
    "sess-personal-eng": [],
  },
});

let state = load();
let timer = 0;

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "null");
    if (raw && raw.version === 5 && raw.projects && raw.sessions && raw.skills) return raw;
  } catch { /* 旧原型数据直接换新种子 */ }
  return seed();
}

function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function botById(id) {
  return state.bots.find((b) => b.id === id);
}

function teamById(id) {
  return state.teams.find((t) => t.id === id);
}

function sessionById(id) {
  return state.sessions.find((s) => s.id === id);
}

function projectById(id) {
  return state.projects.find((p) => p.id === id);
}

function targetOf(session) {
  if (!session) return null;
  return session.targetType === "team" ? teamById(session.targetId) : botById(session.targetId);
}

function engineOf(session) {
  if (!session) return "";
  if (session.targetType === "team") {
    const team = teamById(session.targetId);
    const cap = team && botById(team.captainBotId);
    return cap ? `队长 · ${cap.engine}` : "小队";
  }
  const bot = botById(session.targetId);
  return bot ? bot.engine : "";
}

function sessionBot(session) {
  if (!session) return null;
  if (session.targetType === "team") {
    const team = teamById(session.targetId);
    return team ? botById(team.captainBotId) : null;
  }
  return botById(session.targetId);
}

function allowMcp(session) {
  return sessionBot(session)?.engine !== "dsh";
}

function slashToken(text) {
  const match = /(?:^|\s)\/([^\s]*)$/.exec(text || "");
  return match ? { query: match[1] } : null;
}

function render() {
  document.documentElement.dataset.theme = state.theme === "light" ? "light" : "dark";
  const badgeButtons = document.querySelectorAll(".badge button");
  badgeButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === state.view);
  });
  document.getElementById("stage").innerHTML = state.view === "mobile" ? phone() : desktop();
  save();
}

function desktop() {
  const session = sessionById(state.activeSessionId);
  const project = projectById(state.activeProjectId);
  return `
    <div class="window">
      <div class="titlebar"><div class="traffic"><i class="r"></i><i class="y"></i><i class="g"></i></div><strong>BotMaestro</strong></div>
      <div class="layout">
        ${sidebar()}
        <section class="main">
          ${topBar(session, project)}
          ${state.ctxOpen && project?.sharedPrompt ? `<div class="prompt-strip">${esc(project.sharedPrompt)}</div>` : ""}
          <div class="transcript">${transcript(session)}</div>
          ${composer(session)}
        </section>
        ${state.detailOpen ? detail(session, project) : ""}
      </div>
      ${modal()}
      ${state.menu ? menu() : ""}
    </div>`;
}

function sidebar() {
  const toggle = `<button type="button" class="icon-btn" data-action="collapse" title="${state.sidebarCollapsed ? "展开侧栏" : "收起侧栏"}">${state.sidebarCollapsed ? "»" : "«"}</button>`;
  if (state.sidebarCollapsed) {
    const rails = state.projects.map((p) => {
      const count = state.sessions.filter((s) => s.projectId === p.id && !s.archived).length;
      return `<button type="button" class="rail-btn ${p.id === state.activeProjectId ? "active" : ""}" data-action="rail-project" data-id="${p.id}" title="${esc(p.name)}（${count} 个会话）">${esc(p.name.slice(0, 1))}${count ? `<em>${count}</em>` : ""}</button>`;
    }).join("");
    return `<aside class="sidebar rail">
      <div class="sidebar-head">${toggle}</div>
      <div class="rail-mark" title="已连接">B<span class="dot"></span></div>
      <div class="rail-list">${rails}</div>
      <div class="sidebar-footer"><button class="icon-btn" data-action="open" data-modal="settings" title="设置">⚙</button></div>
    </aside>`;
  }
  const trees = state.projects.map((p) => {
    const open = Boolean(state.expanded[p.id]);
    const all = state.sessions.filter((s) => s.projectId === p.id);
    const visible = all.filter((s) => !s.archived);
    const archived = all.filter((s) => s.archived);
    const rows = visible.map(sessionRow).join("");
    const archShown = Boolean(state.archivedOpen[p.id]);
    const arch = archived.length
      ? `<li class="archived"><button type="button" class="linkish" data-action="toggle-arch" data-id="${p.id}">已归档（${archived.length}）${archShown ? " ▾" : " ▸"}</button>${archShown ? `<ul class="sessions">${archived.map(sessionRow).join("")}</ul>` : ""}</li>`
      : "";
    return `<li>
      <div class="tree-project-row ${p.id === state.activeProjectId ? "active" : ""}">
        <button class="icon-btn chev" data-action="toggle-project" data-id="${p.id}" title="${open ? "收起" : "展开"}">${open ? "▾" : "▸"}</button>
        <button class="session-btn" data-action="project" data-id="${p.id}"><span class="folder-icon" aria-hidden="true">▰</span>${esc(p.name)}</button>
        <span class="count">${visible.length || ""}</span>
      </div>
      ${open ? `<ul class="sessions">${rows || `<li class="muted" style="padding:6px 8px">暂无会话，点上方「＋ 新会话」开始对话。</li>`}${arch}</ul>` : ""}
    </li>`;
  }).join("");
  return `<aside class="sidebar">
    <div class="sidebar-head"><strong>BotMaestro</strong><span class="dot" title="已连接"></span>${toggle}</div>
    <div class="section-label"><span>项目</span><span>
      <button type="button" data-action="open" data-modal="session">＋ 新会话</button>
      <button type="button" data-action="open" data-modal="project">+ 项目</button>
    </span></div>
    <ul class="tree">${trees}</ul>
    <div class="sidebar-footer"><button class="secondary block" data-action="open" data-modal="settings">⚙ 设置</button></div>
  </aside>`;
}

function composer(session) {
  const mcpOk = allowMcp(session);
  const token = slashToken(state.draft);
  const q = (token?.query || "").toLowerCase();
  const skills = token ? state.skills.filter((s) => !q || s.name.toLowerCase().includes(q)) : [];
  const mcps = token && mcpOk ? state.mcps.filter((s) => !q || s.name.toLowerCase().includes(q)) : [];
  const menu = token ? `<div class="slash">
    ${skills.map((s) => `<button type="button" data-action="slash-pick" data-kind="skill" data-id="${s.id}"><em>技能</em> ${esc(s.name)}</button>`).join("")}
    ${mcps.map((s) => `<button type="button" data-action="slash-pick" data-kind="mcp" data-id="${s.id}"><em>MCP</em> ${esc(s.name)}</button>`).join("")}
    ${skills.length + mcps.length === 0 ? `<p class="hint">${mcpOk ? "还没有技能或 MCP。到设置里添加。" : "还没有技能。到设置里添加。"}</p>` : ""}
  </div>` : "";
  const chips = [
    ...state.turnSkills.map((id) => {
      const skill = state.skills.find((s) => s.id === id);
      return `<span class="chip">技能 ${esc(skill?.name || id)} <button type="button" data-action="chip-off" data-kind="skill" data-id="${id}" aria-label="移除技能">✕</button></span>`;
    }),
    ...(mcpOk ? state.turnMcps : []).map((id) => {
      const server = state.mcps.find((s) => s.id === id);
      return `<span class="chip">MCP ${esc(server?.name || id)} <button type="button" data-action="chip-off" data-kind="mcp" data-id="${id}" aria-label="移除 MCP">✕</button></span>`;
    }),
  ];
  if (state.imageChip) {
    chips.push(`<span class="chip">图片 <button type="button" data-action="image-off" aria-label="移除图片">✕</button></span>`);
  }
  const placeholder = !session
    ? "先在左栏选择或新建一个会话…"
    : `${session.targetType === "team" ? "发给小队队长" : "输入消息"}…（/ 引入${mcpOk ? "技能或 MCP" : "技能"}，可粘贴图片）`;
  const locked = !session || state.busy;
  return `<form class="composer" data-action="send">
    <div class="composer-card">
      <div class="composer-resize" title="拖拽调整高度 · 双击恢复自动"></div>
      ${menu}
      ${chips.length ? `<div class="chips">${chips.join("")}</div>` : ""}
      <textarea name="text" rows="1" placeholder="${esc(placeholder)}" ${locked ? "disabled" : ""}>${esc(state.draft)}</textarea>
      <div class="composer-toolbar">
        <button type="button" class="tool-add" data-action="image" title="添加图片" ${locked ? "disabled" : ""}>＋</button>
        <span class="tool-divider"></span>
        <button type="button" data-action="image" ${locked ? "disabled" : ""}>图片</button>
        <button type="button" data-action="open" data-modal="session">新会话</button>
        <span class="tool-spacer"></span>
        ${state.busy ? `<button type="button" data-action="stop">■ 停止</button>` : ""}
        <button class="send-btn" aria-label="发送" title="发送（Enter）" ${locked ? "disabled" : ""}>↑</button>
      </div>
    </div>
  </form>`;
}

function sessionRow(s) {
  return `<li class="session-row">
    <button class="session-btn ${s.id === state.activeSessionId ? "active" : ""}" data-action="session" data-id="${s.id}">
      <span class="name">      ${s.pinned ? `<span class="pin-mark" aria-label="已置顶">⌖</span>` : ""}<em>${esc(s.name)}</em><span class="badge-pill">${s.targetType === "team" ? "小队" : "Bot"}</span></span>
    </button>
    <button class="icon-btn" data-action="menu" data-id="${s.id}" title="更多">⋯</button>
  </li>`;
}

function topBar(session, project) {
  const title = session?.name || project?.name || "BotMaestro";
  const ctx = state.ctxOpen && session ? `<div class="ctx">
    <span>项目 ${esc(project?.name || "")}</span>
    <span>${session.targetType === "team" ? "小队" : "Bot"} ${esc(targetOf(session)?.name || "")}${session.targetType === "team" ? "（队长接单）" : ""}</span>
    <span>会话 <code>${esc(session.id)}</code></span>
    <span>目录 <code>${esc(project?.cwd || "")}</code></span>
  </div>` : "";
  return `<header class="top"><div class="top-main">
      <h1><span class="ttl">${esc(title)}</span>
        <button class="icon-btn" data-action="ctx" title="${state.ctxOpen ? "收起上下文" : "展开上下文"}">${state.ctxOpen ? "▴" : "▾"}</button>
        ${session ? `<span class="pill">${esc(engineOf(session))}</span>` : ""}
      </h1>${ctx}
    </div>
    <div class="top-actions">
      <button class="icon-btn" data-action="theme" title="切换主题">${state.theme === "dark" ? "☼" : "☾"}</button>
      <button class="icon-btn" data-action="detail" title="详情">${state.detailOpen ? "◨" : "◧"}</button>
      <button class="secondary" data-action="clear" ${session ? "" : "disabled"}>清空会话</button>
      <span class="status">已连接</span>
    </div></header>`;
}

function transcript(session) {
  if (!session) {
    return `<div class="empty"><h2>尚无选中会话</h2><p>点「＋ 新会话」选择一个 Bot 或小队。</p></div>`;
  }
  const items = state.messages[session.id] || [];
  if (!items.length) {
    const ideas = session.targetType === "team"
      ? ["给小队下发一个任务", "汇总各成员当前进展"]
      : ["帮我梳理一下当前项目结构", "接下来优先做哪件事？"];
    return `<div class="empty"><h2>${session.targetType === "team" ? "开始与小队协作" : `与 ${esc(session.name)} 对话`}</h2>
      <p>${session.targetType === "team" ? "发给本小队的任务由队长接收。" : "对话单独保存在本项目下。"}</p>
      <div class="suggest">${ideas.map((t) => `<button type="button" data-action="fill" data-text="${esc(t)}">${esc(t)}</button>`).join("")}</div></div>`;
  }
  return items.map((m) => {
    if (m.kind === "approval") {
      if (m.state === "pending") {
        return `<div class="approval"><strong>需要审批 · 写文件</strong><code>${esc(m.summary)}</code>
          <div class="row">
            <button class="primary" data-action="decide" data-id="${m.id}" data-decision="allow">允许一次</button>
            <button class="secondary" data-action="decide" data-id="${m.id}" data-decision="dir">允许目录</button>
            <button class="danger-btn" data-action="decide" data-id="${m.id}" data-decision="deny">拒绝</button>
          </div>
          <p class="hint">真实 CLI 不会发出这张卡片。这是 mock driver 的示意。</p></div>`;
      }
      const label = m.state === "deny" ? "已拒绝" : m.state === "dir" ? "已允许目录" : "已允许一次";
      return `<div class="approval"><span class="muted">${label} · ${esc(m.summary)}</span></div>`;
    }
    const who = m.role === "user" ? "你" : m.role === "member" ? `成员 ${m.memberBotId || m.name}` : "助手";
    const steps = m.steps?.length ? `<div class="steps">${m.steps.map((s) => `<span>${esc(s)}</span>`).join("")}</div>` : "";
    const meta = m.text ? `<div class="msg-meta"><span>${esc(m.ts || "")}</span><button type="button" data-action="copy" data-id="${m.id}">${state.copiedId === m.id ? "已复制" : "复制"}</button></div>` : "";
    return `<article class="bubble ${m.role === "user" ? "user" : ""} ${m.role === "member" ? "member" : ""}"><span class="who">${esc(who)}</span>${steps}${esc(m.text)}${meta}</article>`;
  }).join("") + (state.busy ? `<div class="thinking" aria-live="polite"><span class="thinking-dots"><i></i><i></i><i></i></span>思考中 · 1s</div>` : "");
}

function detail(session, project) {
  const target = targetOf(session);
  const team = session?.targetType === "team" ? target : null;
  const bot = sessionBot(session);
  const engines = ["Codex", "Cursor", "CodeBuddy", "dsh"].map((name) => `<li><strong>${name}</strong><span>原型 · 未探测</span></li>`).join("");
  return `<aside class="detail">
    <div class="detail-section"><h3>项目</h3><p>${esc(project?.name || "—")}</p><p class="muted">工作目录：${esc(project?.cwd || "—")}</p>
      <button class="secondary" data-action="open" data-modal="project-edit">编辑项目…</button>
      <button class="danger-btn" data-action="delete-project">删除项目…</button></div>
    <div class="detail-section"><h3>会话</h3>
      ${session ? `<p>${esc(session.name)}</p><p class="muted"><code>${esc(session.id.slice(0, 8))}…</code>${session.pinned ? " · 已置顶" : ""}${session.archived ? " · 已归档" : ""}</p>
        <button class="secondary" data-action="rename">重命名…</button>
        <button class="secondary" data-action="pin">${session.pinned ? "取消置顶" : "置顶"}</button>
        <button class="secondary" data-action="archive">${session.archived ? "取消归档" : "归档"}</button>
        <button class="danger-btn" data-action="delete-session">删除会话…</button>
        <button type="button" class="linkish" data-action="session-settings">会话设置${state.sessionSettingsOpen ? " ▾" : " ▸"}</button>
        ${state.sessionSettingsOpen ? `<label class="field">工作目录（会话级）<input value="${esc(session.cwd || "")}" placeholder="留空则使用项目设置" data-action="session-cwd" /></label>
          <label class="field">附加指令<textarea rows="3" placeholder="留空则不追加；会追加在 Bot 与项目指令之后" data-action="session-extra">${esc(session.extraPrompt || "")}</textarea></label>
          <p class="hint">原型里改完即记在这个会话上。</p>` : ""}` : `<p class="muted">未选中会话</p>`}
    </div>
    <div class="detail-section"><h3>${team ? "小队" : "Bot"}</h3>
      <p>${esc(target?.name || "—")}</p>
      ${team ? `<p class="muted">队长 ${esc(bot?.name || "")} · ${team.memberBotIds.length} 名成员</p>
        <button class="secondary" data-action="tab-jump" data-tab="teams">编辑小队…</button>` : `<p class="muted">${esc(bot ? `${bot.engine}${bot.model ? ` · ${bot.model}` : ""}` : "")}</p>
        ${bot?.prompt ? `<p class="hint">${esc(bot.prompt)}</p>` : ""}
        <button class="secondary" data-action="tab-jump" data-tab="bots">编辑 Bot…</button>`}
    </div>
    <div class="detail-section"><h3>引擎状态 <button type="button" class="linkish" data-action="engines">刷新</button></h3>
      <ul class="engine-list">${engines}</ul>
      <p class="hint">正式版按 Harness 探测结果显示已安装或不可用。</p>
    </div>
  </aside>`;
}

function menu() {
  const s = sessionById(state.menu);
  if (!s) return "";
  return `<div class="menu" style="left:220px;top:180px">
    <button data-action="pin" data-id="${s.id}">${s.pinned ? "取消置顶" : "置顶"}</button>
    <button data-action="rename" data-id="${s.id}">重命名</button>
    <button data-action="archive" data-id="${s.id}">${s.archived ? "取消归档" : "归档"}</button>
    <button class="danger" data-action="delete-session" data-id="${s.id}">删除</button>
  </div>`;
}

function modal() {
  if (!state.modal) return "";
  const close = `<button class="icon-btn" data-action="close">✕</button>`;
  if (state.modal === "settings") return settingsModal(close);
  if (state.modal === "session") return sessionModal(close);
  if (state.modal === "project" || state.modal === "project-edit") return projectModal(close);
  return "";
}

function settingsModal(close) {
  const tabs = [
    ["account", "账号"],
    ["sync", "同步"],
    ["relay", "远程指挥"],
    ["bots", "Bot 管理"],
    ["teams", "小队管理"],
    ["skills", "技能"],
    ["mcp", "MCP"],
    ["engines", "引擎密钥"],
  ];
  return `<div class="modal"><div class="modal-panel">
    <header><h2>设置</h2>${close}</header>
    <div class="settings">
      <div class="tabs">${tabs.map(([id, label]) => `<button class="${state.settingsTab === id ? "active" : ""}" data-action="tab" data-tab="${id}">${label}</button>`).join("")}</div>
      <div>${settingsBody()}</div>
    </div>
  </div></div>`;
}

function settingsBody() {
  if (state.settingsTab === "account") {
    if (state.loggedIn) {
      return `<p>已登录 ${esc(state.email)}</p><p class="hint">本机 mock 账号，不会发到公网。</p><button class="secondary" data-action="logout">退出</button>`;
    }
    return `<form data-action="login"><label class="field">邮箱<input name="email" type="email" required placeholder="you@example.com" /></label>
      <label class="field">密码<input name="password" type="password" required /></label>
      <button class="primary">登录</button></form>`;
  }
  if (state.settingsTab === "sync") {
    return `<p class="hint">默认同步项目、会话、Bot、小队。transcript 默认关闭。密钥和审批审计不上云。</p>
      <p>状态：${state.loggedIn ? "空闲 · mock" : "未登录"}</p>`;
  }
  if (state.settingsTab === "relay") {
    const box = state.pairingShown ? `<div class="qr">配对二维码<br/>示意</div>
      <p>配对码 <strong><code>482916</code></strong>（5:00 后过期，一次性使用）</p>
      <p class="hint">手机 App 扫码即可绑定。只输配对码时请把下面的密钥一并粘贴到手机，云端看不到这串密钥。</p>
      <p>加密密钥 <code>bm1.demo.7f3a9c</code></p>
      <p class="hint">这是原型里的假密钥，不能拿去连真 relay。</p>` : "";
    return `<p class="hint">用手机 App 远程查看会话、下发消息与审批。默认开启，<code>BOTMAESTRO_RELAY_ENABLED=false</code> 关闭。云端只转发信封。</p>
      <p>状态 <span class="status">云端已连接</span></p>
      <label class="field">云端地址<input value="ws://127.0.0.1:8790/ws" spellcheck="false" /></label>
      <div class="modal-actions"><button type="button" class="secondary">保存并重连</button>
        <button type="button" data-action="gen-pair">${state.pairingShown ? "重新生成配对码" : "生成手机配对码"}</button></div>
      ${box}`;
  }
  if (state.settingsTab === "bots") {
    const draft = state.botDraft || { name: "", engine: "Codex", model: "auto", prompt: "", skillIds: [], mcpIds: [] };
    const rows = state.bots.map((b) => `<p>${esc(b.name)} <span class="badge-pill">${esc(b.engine)}</span> <span class="muted">${esc(b.model || "auto")}</span></p>`).join("");
    const skillChecks = state.skills.map((s) => `<label class="check"><input type="checkbox" name="skill" value="${s.id}" ${draft.skillIds?.includes(s.id) ? "checked" : ""} /> ${esc(s.name)}</label>`).join("")
      || `<p class="hint">还没有技能。到设置 → 技能里添加目录。</p>`;
    const mcpBlock = draft.engine === "dsh"
      ? `<p class="hint">dsh 这一轮不注入 MCP，只使用上面勾选的技能正文。</p>`
      : `<span class="field">MCP</span>${state.mcps.map((s) => `<label class="check"><input type="checkbox" name="mcp" value="${s.id}" ${draft.mcpIds?.includes(s.id) ? "checked" : ""} /> ${esc(s.name)} · ${esc(s.transport)}</label>`).join("") || `<p class="hint">还没有 MCP。到设置 → MCP 里添加服务器。</p>`}`;
    return `${rows}<form data-action="add-bot"><label class="field">名称<input name="name" required placeholder="新助手" value="${esc(draft.name)}" /></label>
      <label class="field">引擎<select name="engine" data-action="bot-engine">${["Codex", "Cursor", "CodeBuddy", "dsh"].map((n) => `<option ${draft.engine === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="field">模型<input name="model" value="${esc(draft.model || "auto")}" placeholder="自动（引擎默认）" /></label>
      <p class="hint">能拉到目录时这里是下拉。原型用手填。</p>
      <label class="field">系统指令<textarea name="prompt" rows="2">${esc(draft.prompt || "")}</textarea></label>
      <span class="field">技能</span>${skillChecks}
      ${mcpBlock}
      <button class="primary">新建 Bot</button></form>`;
  }
  if (state.settingsTab === "teams") {
    const rows = state.teams.map((t) => `<p>${esc(t.name)} · 队长 ${esc(botById(t.captainBotId)?.name || "")}</p>`).join("");
    const opts = state.bots.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
    return `${rows}<form data-action="add-team"><label class="field">名称<input name="name" required /></label>
      <label class="field">队长<select name="captain">${opts}</select></label>
      <button class="primary">新建小队</button></form>
      <p class="hint">成员在正式版里多选。原型只记队长，用来演示全局小队不挂在项目阵容上。</p>`;
  }
  if (state.settingsTab === "skills") {
    const rows = state.skills.map((s) => `<p><strong>${esc(s.name)}</strong><br/><span class="muted">${esc(s.path)}</span> ${s.description ? `<span class="hint">${esc(s.description)}</span>` : ""} <button type="button" class="danger-btn" data-action="del-skill" data-id="${s.id}">删除</button></p>`).join("")
      || `<p class="hint">还没有技能。</p>`;
    return `<p class="hint">填写含 SKILL.md 的目录。Bot 勾选后，正文会写进该 Bot 的提示词。不复制文件，改原文件下次对话即生效。</p>
      <form data-action="add-skill"><label class="field">技能目录<input name="path" required placeholder="/path/to/skill" /></label>
        <button class="primary">添加</button></form>${rows}`;
  }
  if (state.settingsTab === "mcp") {
    const rows = state.mcps.map((s) => `<p><strong>${esc(s.name)}</strong> <span class="badge-pill">${esc(s.transport)}</span> <button type="button" class="danger-btn" data-action="del-mcp" data-id="${s.id}">删除</button></p>`).join("")
      || `<p class="hint">还没有 MCP 服务器。</p>`;
    return `<p class="hint">只在 Cursor、Codex、CodeBuddy 的这一轮调用里带上，不改它们自己的全局配置。环境变量值留在本机，不会进手机中转。dsh 这一轮不注入这些服务器。</p>
      <form data-action="add-mcp"><label class="field">id<input name="id" required placeholder="github" /></label>
        <label class="field">名称<input name="name" required /></label>
        <label class="field">传输<select name="transport"><option>stdio</option><option>http</option></select></label>
        <label class="field">命令或 URL<input name="command" placeholder="npx 或 https://example.com/mcp" /></label>
        <button class="primary">添加</button></form>${rows}`;
  }
  return `<p class="hint">Cursor 的 Key 只注入当前进程，或在桌面端进钥匙串。不写入 settings.json。dsh 不在这里配密钥。</p>
    <label class="field">Cursor API Key<input type="password" placeholder="未保存到原型" /></label>`;
}

function sessionModal(close) {
  const q = state.sessionQuery.trim().toLowerCase();
  const list = state.sessionTab === "team"
    ? state.teams.filter((t) => !q || t.name.toLowerCase().includes(q)).map((t) => ({ id: `team:${t.id}`, label: t.name, sub: "小队" }))
    : state.bots.filter((b) => !q || b.name.toLowerCase().includes(q)).map((b) => ({ id: `bot:${b.id}`, label: b.name, sub: `${b.engine}${b.model ? ` · ${b.model}` : ""}` }));
  const empty = state.sessionTab === "team"
    ? "暂无小队，可先在「设置 → 小队管理」中新建。"
    : "暂无 Bot，可先在「设置 → Bot 管理」中新建。";
  const options = list.length
    ? list.map((item, i) => `<label class="check"><input type="radio" name="target" value="${item.id}" ${i === 0 ? "checked" : ""} /> ${esc(item.label)} <span class="muted">${esc(item.sub)}</span></label>`).join("")
    : `<p class="hint">${empty}</p>`;
  const projects = state.view === "mobile"
    ? `<label class="field">项目<select name="projectId">${state.projects.map((p) => `<option value="${p.id}" ${p.id === state.activeProjectId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>`
    : `<input type="hidden" name="projectId" value="${esc(state.activeProjectId)}" />`;
  return `<div class="modal"><form class="modal-panel" data-action="create-session">
    <header><h2>新建会话</h2>${close}</header>
    ${projects}
    <div class="seg">
      <button type="button" class="${state.sessionTab === "bot" ? "primary" : "secondary"}" data-action="session-tab" data-tab="bot">Bot</button>
      <button type="button" class="${state.sessionTab === "team" ? "primary" : "secondary"}" data-action="session-tab" data-tab="team">小队</button>
    </div>
    <label class="field">搜索<input data-action="session-search" value="${esc(state.sessionQuery)}" placeholder="${state.sessionTab === "team" ? "按小队名称过滤…" : "按 Bot 名称过滤…"}" /></label>
    <div class="field">${options}</div>
    <label class="field">会话名（可空）<input name="name" placeholder="默认用对象名" /></label>
    <div class="modal-actions"><button class="primary" ${list.length ? "" : "disabled"}>创建</button></div>
  </form></div>`;
}

function projectModal(close) {
  const editing = state.modal === "project-edit" ? projectById(state.activeProjectId) : null;
  return `<div class="modal"><form class="modal-panel" data-action="save-project">
    <header><h2>${editing ? "编辑项目" : "新建项目"}</h2>${close}</header>
    <label class="field">项目名称<input name="name" required value="${esc(editing?.name || "")}" placeholder="例如：电商后台" /></label>
    <label class="field">项目指令<textarea name="sharedPrompt" rows="3">${esc(editing?.sharedPrompt || "")}</textarea></label>
    <label class="field">工作目录<input name="cwd" value="${esc(editing?.cwd || "")}" /></label>
    <p class="hint">没有阵容勾选。Bot 和小队是全局的，在会话里选用。</p>
    <div class="modal-actions"><button class="primary">保存</button></div>
  </form></div>`;
}

function phone() {
  const screen = !state.paired || state.mobileScreen === "pair" ? pairScreen() : state.mobileScreen === "chat" ? chatScreen() : state.mobileScreen === "m-settings" ? mobileSettings() : tabScreen();
  return `<div class="phone-wrap"><div class="phone">${screen}</div><p class="hint">原型。执行仍标在电脑上，这里只演示指挥。</p></div>`;
}

function pairScreen() {
  return `<div class="sheet">
    <h2>远程指挥</h2>
    <p class="hint">扫码，或输入电脑上的 6 位码，并粘贴加密密钥。没有密钥不能配对。</p>
    <div class="qr">扫码示意</div>
    <form data-action="pair">
      <label class="field">配对码<input name="code" inputmode="numeric" maxlength="6" placeholder="482916" /></label>
      <label class="field">加密密钥<input name="key" placeholder="bm1.demo.7f3a9c" /></label>
      <button class="primary block">配对</button>
    </form>
    ${state.notice ? `<p class="hint">${esc(state.notice)}</p>` : ""}
  </div>`;
}

function tabScreen() {
  let body = "";
  if (state.mobileTab === "sessions") body = mobileSessions();
  else if (state.mobileTab === "devices") body = mobileDevices();
  else body = mobileMe();
  return `<div class="screen">${body}<nav class="tabbar">
    <button class="${state.mobileTab === "sessions" ? "active" : ""}" data-action="mtab" data-tab="sessions">会话</button>
    <button class="${state.mobileTab === "devices" ? "active" : ""}" data-action="mtab" data-tab="devices">设备</button>
    <button class="${state.mobileTab === "me" ? "active" : ""}" data-action="mtab" data-tab="me">我的</button>
  </nav></div>`;
}

function mobileSessions() {
  const groups = state.projects.map((p) => {
    const list = state.sessions.filter((s) => s.projectId === p.id && !s.archived);
    const rows = list.map((s) => `<button class="m-row" data-action="m-open" data-id="${s.id}"><strong>${esc(s.name)}</strong><span>${s.targetType === "team" ? "小队" : "Bot"} · ${esc(engineOf(s))}</span></button>`).join("");
    return `<div class="group-h"><span>${esc(p.name)}</span><span>${list.length}</span></div>${rows || `<p class="muted" style="padding:0 16px">暂无会话</p>`}`;
  }).join("");
  return `<div class="fill"><div class="phone-top"><span><span class="dot"></span> 我的电脑</span><button class="primary" data-action="open" data-modal="session">＋ 新会话</button></div>
    <div class="phone-body">${groups}</div>${state.modal === "session" ? sessionModal(`<button class="icon-btn" data-action="close">✕</button>`) : ""}</div>`;
}

function mobileDevices() {
  return `<div class="fill"><div class="phone-body sheet">
    <div class="m-row"><strong>我的电脑</strong><span>在线（Harness 运行中）</span></div>
    <button class="primary block" data-action="go-pair">+ 添加设备（重新配对）</button>
    <button class="danger-btn block" style="margin-top:8px" data-action="unbind">解绑</button>
  </div></div>`;
}

function mobileMe() {
  return `<div class="fill"><div class="phone-body">
    <div class="sheet"><strong>我的电脑</strong><p class="muted">云端连接：在线</p><p class="muted">ws://127.0.0.1:8790/ws</p></div>
    <button class="m-row" data-action="m-settings"><strong>设置</strong></button>
    <button class="m-row" data-action="unbind"><strong style="color:var(--danger)">退出登录</strong></button>
  </div></div>`;
}

function mobileSettings() {
  return `<div class="phone-top"><button data-action="m-back">‹ 返回</button><strong>设置</strong><span></span></div>
    <div class="sheet">
      <p>应用内通知 <span class="muted">开</span></p>
      <p>外观</p>
      <div class="seg">
        <button class="secondary ${state.theme === "system" ? "primary" : ""}" data-action="m-theme" data-theme="system">系统</button>
        <button class="secondary ${state.theme === "light" ? "primary" : ""}" data-action="m-theme" data-theme="light">浅色</button>
        <button class="secondary ${state.theme === "dark" ? "primary" : ""}" data-action="m-theme" data-theme="dark">深色</button>
      </div>
      <label class="field">云端中转地址<input value="ws://127.0.0.1:8790/ws" /></label>
      <p class="hint">可带 ?sharecode=。键盘弹不出时，正式版用系统弹窗填写。原型不保存这栏。</p>
    </div>`;
}

function chatScreen() {
  const session = sessionById(state.activeSessionId);
  const items = (state.messages[session?.id] || []).map((m) => {
    if (m.kind === "approval") {
      if (m.state !== "pending") return `<div class="approval m-msg"><span class="muted">${m.state === "deny" ? "已拒绝" : "已允许一次"}</span></div>`;
      return `<div class="approval m-msg"><strong>需要你的批准</strong><code>${esc(m.summary)}</code>
        <div class="row"><button class="primary" data-action="decide" data-id="${m.id}" data-decision="allow">允许一次</button>
        <button class="danger-btn" data-action="decide" data-id="${m.id}" data-decision="deny">拒绝</button></div>
        <p class="hint">手机没有「允许目录」。</p></div>`;
    }
    const who = m.role === "user" ? "你" : m.role === "member" ? `成员 ${m.memberBotId || m.name}` : (m.name || "助手");
    return `<article class="bubble m-msg ${m.role === "user" ? "user" : ""}"><span class="who">${esc(who)}</span>${esc(m.text)}</article>`;
  }).join("");
  return `<div class="phone-top"><button data-action="m-back">‹</button><strong>${esc(session?.name || "")}</strong>${state.busy ? `<button data-action="stop">停止</button>` : "<span></span>"}</div>
    <div class="phone-body">${items}</div>
    <form class="m-composer" data-action="send"><input name="text" placeholder="发消息" /><button class="primary">发送</button></form>`;
}

function uid(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

document.body.addEventListener("click", (e) => {
  const draft = document.querySelector(".composer textarea");
  if (draft) state.draft = draft.value;
  const el = e.target.closest("[data-action]");
  if (!el || el.tagName === "FORM") return;
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return;
  const action = el.dataset.action;
  if (action === "send") return;
  if (action === "view") {
    state.view = el.dataset.view;
    state.modal = null;
    render();
    return;
  }
  handle(action, el, null);
});

document.body.addEventListener("input", (e) => {
  const ta = e.target.closest(".composer textarea");
  if (ta) {
    const start = ta.selectionStart;
    state.draft = ta.value;
    const token = slashToken(ta.value);
    const sig = token ? token.query : null;
    if (sig !== state.slashQuery) {
      state.slashQuery = sig;
      render();
      const next = document.querySelector(".composer textarea");
      if (next) {
        next.focus();
        next.setSelectionRange(start, start);
      }
    }
    return;
  }
  const search = e.target.closest("[data-action='session-search']");
  if (search) {
    const start = search.selectionStart;
    state.sessionQuery = search.value;
    render();
    const next = document.querySelector("[data-action='session-search']");
    if (next) {
      next.focus();
      next.setSelectionRange(start, start);
    }
    return;
  }
  const cwd = e.target.closest("[data-action='session-cwd']");
  const extra = e.target.closest("[data-action='session-extra']");
  const s = sessionById(state.activeSessionId);
  if (s && cwd) s.cwd = cwd.value;
  if (s && extra) s.extraPrompt = extra.value;
});

document.body.addEventListener("change", (e) => {
  const sel = e.target.closest("[data-action='bot-engine']");
  if (!sel) return;
  const form = sel.closest("form");
  if (!form) return;
  state.botDraft = {
    name: form.name.value,
    engine: sel.value,
    model: form.model.value,
    prompt: form.prompt.value,
    skillIds: [...form.querySelectorAll("input[name=skill]:checked")].map((i) => i.value),
    mcpIds: [...form.querySelectorAll("input[name=mcp]:checked")].map((i) => i.value),
  };
  render();
});

document.body.addEventListener("submit", (e) => {
  const form = e.target.closest("form");
  if (!form) return;
  e.preventDefault();
  const action = form.dataset.action;
  handle(action, form, new FormData(form));
});

function handle(action, el, form) {
  const session = () => sessionById(el.dataset.id || state.activeSessionId);
  if (action === "toggle-project") {
    state.expanded[el.dataset.id] = !state.expanded[el.dataset.id];
  } else if (action === "toggle-arch") {
    state.archivedOpen[el.dataset.id] = !state.archivedOpen[el.dataset.id];
  } else if (action === "collapse") {
    state.sidebarCollapsed = !state.sidebarCollapsed;
  } else if (action === "rail-project") {
    const id = el.dataset.id;
    state.activeProjectId = id;
    state.expanded[id] = true;
    const first = state.sessions.find((s) => s.projectId === id && !s.archived);
    if (first) state.activeSessionId = first.id;
    state.sidebarCollapsed = false;
  } else if (action === "project") {
    const id = el.dataset.id;
    state.expanded[id] = true;
    state.activeProjectId = id;
    const first = state.sessions.find((s) => s.projectId === id && !s.archived);
    if (first) state.activeSessionId = first.id;
    state.menu = null;
  } else if (action === "session") {
    const s = sessionById(el.dataset.id);
    state.activeSessionId = s.id;
    state.activeProjectId = s.projectId;
    state.menu = null;
  } else if (action === "menu") {
    state.menu = state.menu === el.dataset.id ? null : el.dataset.id;
  } else if (action === "ctx") state.ctxOpen = !state.ctxOpen;
  else if (action === "detail") state.detailOpen = !state.detailOpen;
  else if (action === "theme") state.theme = state.theme === "dark" ? "light" : "dark";
  else if (action === "open") state.modal = el.dataset.modal;
  else if (action === "close") state.modal = null;
  else if (action === "tab") state.settingsTab = el.dataset.tab;
  else if (action === "clear") {
    const s = session();
    if (s) state.messages[s.id] = [];
  } else if (action === "fill") state.draft = el.dataset.text;
  else if (action === "pin") {
    const s = session();
    if (s) s.pinned = !s.pinned;
    state.menu = null;
  } else if (action === "archive") {
    const s = session();
    if (s) s.archived = !s.archived;
    state.menu = null;
  } else if (action === "rename") {
    const s = session();
    const name = s && window.prompt("会话名称", s.name);
    if (s && name && name.trim()) s.name = name.trim();
    state.menu = null;
  } else if (action === "delete-session") {
    const s = session();
    if (s && window.confirm(`删除会话「${s.name}」？聊天记录不可恢复。`)) {
      state.sessions = state.sessions.filter((x) => x.id !== s.id);
      if (state.activeSessionId === s.id) state.activeSessionId = "";
    }
    state.menu = null;
  } else if (action === "login" && form) {
    state.loggedIn = true;
    state.email = String(form.get("email") || "");
  } else if (action === "logout") state.loggedIn = false;
  else if (action === "add-bot" && form) {
    const engine = String(form.get("engine"));
    state.bots.push({
      id: uid("bot"),
      name: String(form.get("name")),
      engine,
      model: String(form.get("model") || "auto"),
      prompt: String(form.get("prompt") || ""),
      skillIds: form.getAll("skill"),
      mcpServerIds: engine === "dsh" ? [] : form.getAll("mcp"),
    });
    state.botDraft = null;
  } else if (action === "add-skill" && form) {
    const path = String(form.get("path") || "").trim();
    if (path) {
      const name = path.split("/").filter(Boolean).pop() || "技能";
      state.skills.push({ id: uid("skill"), name, description: "", path });
    }
  } else if (action === "del-skill") {
    state.skills = state.skills.filter((s) => s.id !== el.dataset.id);
    state.turnSkills = state.turnSkills.filter((id) => id !== el.dataset.id);
  } else if (action === "add-mcp" && form) {
    const id = String(form.get("id") || "").trim();
    const name = String(form.get("name") || "").trim();
    if (id && name) {
      state.mcps.push({ id, name, transport: String(form.get("transport") || "stdio") });
    }
  } else if (action === "del-mcp") {
    state.mcps = state.mcps.filter((s) => s.id !== el.dataset.id);
    state.turnMcps = state.turnMcps.filter((id) => id !== el.dataset.id);
  } else if (action === "gen-pair") state.pairingShown = true;
  else if (action === "session-tab") {
    state.sessionTab = el.dataset.tab;
    state.sessionQuery = "";
  } else if (action === "tab-jump") {
    state.modal = "settings";
    state.settingsTab = el.dataset.tab;
  } else if (action === "session-settings") state.sessionSettingsOpen = !state.sessionSettingsOpen;
  else if (action === "delete-project") {
    if (state.projects.length <= 1) {
      window.alert("至少保留 1 个项目。");
    } else {
      const p = projectById(state.activeProjectId);
      const n = state.sessions.filter((s) => s.projectId === p?.id).length;
      if (p && window.confirm(`删除项目「${p.name}」？将同时删除 ${n} 个会话，不可恢复。`)) {
        state.sessions = state.sessions.filter((s) => s.projectId !== p.id);
        state.projects = state.projects.filter((x) => x.id !== p.id);
        state.activeProjectId = state.projects[0]?.id || "";
        state.activeSessionId = state.sessions.find((s) => s.projectId === state.activeProjectId)?.id || "";
      }
    }
  } else if (action === "image") state.imageChip = true;
  else if (action === "image-off") state.imageChip = false;
  else if (action === "slash-pick") {
    const id = el.dataset.id;
    if (el.dataset.kind === "skill" && !state.turnSkills.includes(id)) state.turnSkills.push(id);
    if (el.dataset.kind === "mcp" && !state.turnMcps.includes(id)) state.turnMcps.push(id);
    state.draft = state.draft.replace(/(?:^|\s)\/[^\s]*$/, "").trim();
    state.slashQuery = null;
  } else if (action === "chip-off") {
    if (el.dataset.kind === "skill") state.turnSkills = state.turnSkills.filter((id) => id !== el.dataset.id);
    else state.turnMcps = state.turnMcps.filter((id) => id !== el.dataset.id);
  } else if (action === "copy") {
    const s = sessionById(state.activeSessionId);
    const item = (state.messages[s?.id] || []).find((m) => m.id === el.dataset.id);
    if (item?.text && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(item.text);
    }
    state.copiedId = el.dataset.id;
    window.setTimeout(() => {
      if (state.copiedId === el.dataset.id) {
        state.copiedId = "";
        render();
      }
    }, 1500);
  } else if (action === "add-team" && form) {
    state.teams.push({ id: uid("team"), name: String(form.get("name")), captainBotId: String(form.get("captain")), memberBotIds: [] });
  } else if (action === "create-session" && form) {
    const target = String(form.get("target") || "");
    if (!target.includes(":")) return;
    const [targetType, targetId] = target.split(":");
    const projectId = String(form.get("projectId"));
    const obj = targetType === "team" ? teamById(targetId) : botById(targetId);
    const name = String(form.get("name") || "").trim() || obj?.name || "新会话";
    const id = uid("sess");
    state.sessions.push({ id, projectId, targetType, targetId, name, pinned: false, archived: false });
    state.messages[id] = [];
    state.activeProjectId = projectId;
    state.activeSessionId = id;
    state.expanded[projectId] = true;
    state.modal = null;
    state.sessionQuery = "";
    if (state.view === "mobile") state.mobileScreen = "chat";
  } else if (action === "save-project" && form) {
    if (state.modal === "project-edit") {
      const p = projectById(state.activeProjectId);
      if (p) {
        p.name = String(form.get("name"));
        p.sharedPrompt = String(form.get("sharedPrompt") || "");
        p.cwd = String(form.get("cwd") || "");
      }
    } else {
      const id = uid("proj");
      state.projects.push({ id, name: String(form.get("name")), sharedPrompt: String(form.get("sharedPrompt") || ""), cwd: String(form.get("cwd") || "") });
      state.activeProjectId = id;
      state.expanded[id] = true;
      state.activeSessionId = "";
    }
    state.modal = null;
  } else if (action === "send" && form) {
    const s = sessionById(state.activeSessionId);
    const text = String(form.get("text") || "").trim();
    if (!s || state.busy || (!text && !state.imageChip && state.turnSkills.length + state.turnMcps.length === 0)) return;
    const tags = [
      ...state.turnSkills.map((id) => state.skills.find((x) => x.id === id)?.name || id),
      ...state.turnMcps.map((id) => state.mcps.find((x) => x.id === id)?.name || id),
    ];
    const shown = [text, state.imageChip ? "[图片]" : "", tags.length ? `（本轮引入 ${tags.join("、")}）` : ""].filter(Boolean).join("\n");
    const list = state.messages[s.id] || (state.messages[s.id] = []);
    list.push({ id: uid("m"), role: "user", text: shown, ts: "刚刚" });
    state.draft = "";
    state.turnSkills = [];
    state.turnMcps = [];
    state.imageChip = false;
    state.slashQuery = null;
    state.busy = true;
    render();
    timer = window.setTimeout(() => {
      if (!state.busy) return;
      const who = s.targetType === "team" ? `${botById(teamById(s.targetId)?.captainBotId)?.name || "队长"} · 队长` : s.name;
      list.push({ id: uid("m"), role: "assistant", name: who, text: "收到。这是原型里的示意回复，不会调用引擎。" });
      state.busy = false;
      render();
    }, 700);
    return;
  } else if (action === "stop") {
    state.busy = false;
    window.clearTimeout(timer);
  } else if (action === "decide") {
    const s = sessionById(state.activeSessionId);
    const item = (state.messages[s?.id] || []).find((m) => m.id === el.dataset.id);
    if (item) item.state = el.dataset.decision;
  } else if (action === "mtab") {
    state.mobileTab = el.dataset.tab;
    state.mobileScreen = "tabs";
    state.modal = null;
  } else if (action === "m-open") {
    const s = sessionById(el.dataset.id);
    state.activeSessionId = s.id;
    state.activeProjectId = s.projectId;
    state.mobileScreen = "chat";
  } else if (action === "m-back") state.mobileScreen = "tabs";
  else if (action === "m-settings") state.mobileScreen = "m-settings";
  else if (action === "m-theme") state.theme = el.dataset.theme;
  else if (action === "go-pair") {
    state.mobileScreen = "pair";
    state.notice = "";
  } else if (action === "unbind") {
    state.paired = false;
    state.mobileScreen = "pair";
    state.notice = "";
  } else if (action === "pair" && form) {
    const code = String(form.get("code") || "").replace(/\D/g, "");
    const key = String(form.get("key") || "").trim();
    if (code.length !== 6 || !key) {
      state.notice = "请填写 6 位配对码，并粘贴电脑上的加密密钥。";
    } else {
      state.paired = true;
      state.mobileScreen = "tabs";
      state.mobileTab = "sessions";
      state.notice = "";
    }
  }
  render();
}

const hash = location.hash;
if (hash === "#mobile" || hash === "#pair") state.view = "mobile";
if (hash === "#pair") {
  state.paired = false;
  state.mobileScreen = "pair";
}
if (hash === "#settings" || hash === "#settings-bots") {
  state.view = "desktop";
  state.modal = "settings";
  state.settingsTab = hash === "#settings-bots" ? "bots" : "account";
}

render();
