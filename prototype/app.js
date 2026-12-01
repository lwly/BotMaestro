const KEY = "botmaestro_prototype_v4";

const seed = () => ({
  version: 4,
  view: "desktop",
  theme: "dark",
  activeProjectId: "work",
  activeSessionId: "sess-work-eng",
  expanded: { work: true, personal: false },
  ctxOpen: false,
  detailOpen: false,
  modal: null,
  settingsTab: "account",
  menu: null,
  loggedIn: false,
  email: "",
  mobileTab: "sessions",
  mobileScreen: "tabs",
  paired: true,
  draft: "",
  busy: false,
  notice: "",
  projects: [
    { id: "work", name: "工作", sharedPrompt: "本项目用于 bot 项目研发。", cwd: "~/work/project/bot" },
    { id: "personal", name: "个人", sharedPrompt: "学习与实验。", cwd: "~/notes" },
  ],
  bots: [
    { id: "eng", name: "工程助手", engine: "Codex", prompt: "你是本项目的工程助手。" },
    { id: "review", name: "代码评审", engine: "Codex", prompt: "侧重只读分析与风险列表。" },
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
      { id: "a1", role: "assistant", name: "工程助手", text: "Harness 在 127.0.0.1:8799 提供 GET /health。桌面和 Web 共用这一条。" },
    ],
    "sess-work-review": [],
    "sess-work-squad": [
      { id: "u2", role: "user", text: "给小队一个任务：核对审批卡片文案。" },
      { id: "a2", role: "assistant", name: "工程助手 · 队长", text: "我来拆。评审看按钮，我汇总差异。" },
      { id: "m2", role: "member", name: "代码评审", text: "桌面是允许一次 / 允许目录 / 拒绝。手机只有允许一次和拒绝。" },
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
    if (raw && raw.version === 4 && raw.projects && raw.sessions) return raw;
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

function render() {
  document.documentElement.dataset.theme = state.theme;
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
          <form class="composer" data-action="send">
            <textarea name="text" placeholder="${session ? (session.targetType === "team" ? "发给小队队长…" : "输入消息，Enter 发送") : "先在左栏选择会话"}" ${session ? "" : "disabled"}>${esc(state.draft)}</textarea>
            ${state.busy ? `<button type="button" class="danger-btn" data-action="stop">停止</button>` : `<button class="primary" ${session ? "" : "disabled"}>发送</button>`}
          </form>
        </section>
        ${state.detailOpen ? detail(session, project) : ""}
      </div>
      ${modal()}
      ${state.menu ? menu() : ""}
    </div>`;
}

function sidebar() {
  const trees = state.projects.map((p) => {
    const open = Boolean(state.expanded[p.id]);
    const all = state.sessions.filter((s) => s.projectId === p.id);
    const visible = all.filter((s) => !s.archived);
    const archived = all.filter((s) => s.archived);
    const rows = visible.map(sessionRow).join("");
    const arch = archived.length
      ? `<li class="muted" style="padding:4px 8px">已归档（${archived.length}）</li>${archived.map(sessionRow).join("")}`
      : "";
    return `<li>
      <div class="tree-project-row ${p.id === state.activeProjectId ? "active" : ""}">
        <button class="icon-btn chev" data-action="toggle-project" data-id="${p.id}" title="${open ? "收起" : "展开"}">${open ? "▾" : "▸"}</button>
        <button class="session-btn" data-action="project" data-id="${p.id}">📁 ${esc(p.name)}</button>
        <span class="count">${visible.length || ""}</span>
      </div>
      ${open ? `<ul class="sessions">${rows || `<li class="muted" style="padding:6px 8px">暂无会话</li>`}${arch}</ul>` : ""}
    </li>`;
  }).join("");
  return `<aside class="sidebar">
    <div class="sidebar-head"><strong>BotMaestro</strong><span class="dot" title="已连接"></span></div>
    <div class="section-label"><span>项目</span><span>
      <button type="button" data-action="open" data-modal="session">＋ 新会话</button>
      <button type="button" data-action="open" data-modal="project">+ 项目</button>
    </span></div>
    <ul class="tree">${trees}</ul>
    <div class="sidebar-footer"><button class="secondary block" data-action="open" data-modal="settings">⚙ 设置</button></div>
  </aside>`;
}

function sessionRow(s) {
  return `<li class="session-row">
    <button class="session-btn ${s.id === state.activeSessionId ? "active" : ""}" data-action="session" data-id="${s.id}">
      <span class="name">${s.pinned ? "📌 " : ""}<em>${esc(s.name)}</em><span class="badge-pill">${s.targetType === "team" ? "小队" : "Bot"}</span></span>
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
      <button class="icon-btn" data-action="theme" title="切换主题">${state.theme === "dark" ? "☀️" : "🌙"}</button>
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
    const who = m.role === "user" ? "我" : m.name;
    return `<article class="bubble ${m.role === "user" ? "user" : ""}"><span class="who">${esc(who)}</span>${esc(m.text)}</article>`;
  }).join("") + (state.busy ? `<article class="bubble"><span class="who">正在生成</span>…</article>` : "");
}

function detail(session, project) {
  const target = targetOf(session);
  const team = session?.targetType === "team" ? target : null;
  return `<aside class="detail">
    <div class="detail-section"><h3>项目</h3><p>${esc(project?.name || "—")}</p><p class="muted">工作目录：${esc(project?.cwd || "—")}</p>
      <button class="secondary" data-action="open" data-modal="project-edit">编辑项目…</button></div>
    <div class="detail-section"><h3>会话</h3>
      ${session ? `<p>${esc(session.name)}</p><p class="muted"><code>${esc(session.id)}</code>${session.pinned ? " · 已置顶" : ""}${session.archived ? " · 已归档" : ""}</p>
        <button class="secondary" data-action="rename">重命名…</button>
        <button class="secondary" data-action="pin">${session.pinned ? "取消置顶" : "置顶"}</button>
        <button class="secondary" data-action="archive">${session.archived ? "取消归档" : "归档"}</button>
        <button class="danger-btn" data-action="delete-session">删除会话…</button>
        <p class="hint">会话级工作目录和附加指令留空则沿用项目。</p>` : `<p class="muted">未选中会话</p>`}
    </div>
    <div class="detail-section"><h3>${team ? "小队" : "Bot"}</h3>
      <p>${esc(target?.name || "—")}</p>
      ${team ? `<p class="muted">队长 ${esc(botById(team.captainBotId)?.name || "")} · ${team.memberBotIds.length} 名成员</p>` : `<p class="muted">${esc(target?.engine || "")}</p>`}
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
    return `<p class="hint">用手机远程查看会话、下发消息和审批。默认开启，设 BOTMAESTRO_RELAY_ENABLED=false 可关。云端只转发信封。</p>
      <div class="qr">配对二维码<br/>示意</div>
      <div class="pair-code">482916</div>
      <p class="hint">5 分钟内一次性。只输配对码时，把下面的密钥一并粘贴到手机。云端看不到这串。</p>
      <p>加密密钥 <code class="mono">bm1.demo.7f3a9c</code></p>
      <p class="hint">这是原型里的假密钥，不能拿去连真 relay。</p>`;
  }
  if (state.settingsTab === "bots") {
    const rows = state.bots.map((b) => `<p>${esc(b.name)} <span class="badge-pill">${esc(b.engine)}</span></p>`).join("");
    return `${rows}<form data-action="add-bot"><label class="field">名称<input name="name" required placeholder="文档官" /></label>
      <label class="field">引擎<select name="engine"><option>Codex</option><option>Cursor</option><option>CodeBuddy</option><option>DeepSeek</option></select></label>
      <label class="field">人设<textarea name="prompt" rows="2"></textarea></label>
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
  return `<p class="hint">Cursor 与 DeepSeek 的 Key 只注入当前进程，或在桌面端进钥匙串。不写入 settings.json。</p>
    <label class="field">Cursor API Key<input type="password" placeholder="未保存到原型" /></label>
    <label class="field">DeepSeek API Key<input type="password" placeholder="未保存到原型" /></label>`;
}

function sessionModal(close) {
  const bots = state.bots.map((b) => `<option value="bot:${b.id}">${esc(b.name)} · ${esc(b.engine)}</option>`).join("");
  const teams = state.teams.map((t) => `<option value="team:${t.id}">${esc(t.name)} · 小队</option>`).join("");
  const projects = state.projects.map((p) => `<option value="${p.id}" ${p.id === state.activeProjectId ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  return `<div class="modal"><form class="modal-panel" data-action="create-session">
    <header><h2>新建会话</h2>${close}</header>
    <label class="field">项目<select name="projectId">${projects}</select></label>
    <label class="field">对象<select name="target">${bots}${teams}</select></label>
    <label class="field">会话名（可空）<input name="name" placeholder="默认用对象名" /></label>
    <div class="modal-actions"><button class="primary">创建</button></div>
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
      <div class="seg"><button class="secondary ${state.theme === "dark" ? "primary" : ""}" data-action="m-theme" data-theme="dark">深色</button>
        <button class="secondary" data-action="m-theme" data-theme="light">浅色</button></div>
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
    return `<article class="bubble m-msg ${m.role === "user" ? "user" : ""}"><span class="who">${esc(m.role === "user" ? "我" : m.name)}</span>${esc(m.text)}</article>`;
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
    state.bots.push({ id: uid("bot"), name: String(form.get("name")), engine: String(form.get("engine")), prompt: String(form.get("prompt") || "") });
  } else if (action === "add-team" && form) {
    state.teams.push({ id: uid("team"), name: String(form.get("name")), captainBotId: String(form.get("captain")), memberBotIds: [] });
  } else if (action === "create-session" && form) {
    const [targetType, targetId] = String(form.get("target")).split(":");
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
    if (!s || !text || state.busy) return;
    const list = state.messages[s.id] || (state.messages[s.id] = []);
    list.push({ id: uid("m"), role: "user", text });
    state.draft = "";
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
