/* BotMaestro 交互原型 · 频道 + localStorage */
(function () {
  const STORAGE_WORKSPACE = "botmaestro_prototype_workspace";
  const STORAGE_BOTS_LEGACY = "botmaestro_prototype_bots";
  const STORAGE_SETTINGS = "botmaestro_prototype_settings";
  const STORAGE_THEME = "botmaestro_prototype_theme";
  const WORKSPACE_VERSION = 3;

  const ENGINE_META = {
    cursor: { label: "Cursor Agent", pillClass: "cursor", icon: "mouse-pointer-2", models: ["composer-2", "auto"] },
    codex: { label: "Codex", pillClass: "codex", icon: "cpu", models: ["gpt-5.4-codex", "auto"] },
    codebuddy: { label: "CodeBuddy", pillClass: "codebuddy", icon: "sparkles", models: ["default", "auto"] },
  };

  const DEFAULT_CHANNELS = [
    {
      id: "work",
      name: "工作",
      sharedPrompt: "本频道用于 bot 项目研发：优先 Harness、Driver、原型与测试。",
      cwd: "/Users/you/work/project/bot",
      botIds: ["eng", "review", "docs"],
      teamIds: ["squad-dev"],
    },
    {
      id: "personal",
      name: "个人",
      sharedPrompt: "学习笔记与个人实验，不要修改生产仓库。",
      cwd: "~/notes",
      botIds: ["study"],
      teamIds: [],
    },
  ];

  const DEFAULT_TEAMS = [
    {
      id: "squad-dev",
      name: "研发小队",
      avatar: "队",
      subtitle: "队长接单并分派成员",
      captainBotId: "eng",
      memberBotIds: ["review", "docs"],
      threads: {
        work: {
          time: "20:15",
          preview: "队长：已安排评审与文档",
          unread: 0,
          pinned: true,
          approvalPending: false,
          messages: [
            { role: "user", text: "帮我把 harness 权限模型梳理一遍，并更新 PRD 相关段落。" },
            {
              role: "bot",
              name: "研发小队 · 队长 工程助手",
              html: `收到任务。我将作为<strong>队长</strong>协调本小队：<br/>
                <strong>① 代码评审</strong> 只读审查权限边界；<strong>② 文档官</strong> 同步 PRD。<br/>
                我先产出实施计划，再依次唤醒成员。`,
              chips: ["队长接单", "待分派 ×2"],
              teamMeta: { kind: "plan" },
            },
            {
              role: "bot",
              name: "代码评审 · 成员",
              html: "【成员回报】发现 3 点：审批超时、SSE 快照、cwd 校验。",
              chips: ["成员完成"],
              teamMeta: { memberId: "review" },
            },
          ],
        },
        personal: emptyThread(),
      },
    },
  ];

  const DEFAULT_BOTS = [
    {
      id: "eng",
      name: "工程助手",
      avatar: "工",
      avatarClass: "cursor",
      engine: "cursor",
      model: "composer-2",
      subtitle: "专注本仓库实现与重构",
      prompt: "你是资深工程师。改代码前说明计划；执行命令和写文件前必须等待用户批准。",
      cwd: "/Users/you/work/project/bot",
      threads: {
        work: {
          time: "21:38",
          preview: "等待你批准运行测试…",
          unread: 1,
          pinned: false,
          approvalPending: true,
          messages: [
            {
              role: "bot",
              name: "工程助手 · Cursor Agent",
              html: `我已阅读 <code>src/harness/registry.ts</code>。建议在 Driver 层增加 <strong>Cursor Agent</strong> 的 stream 解析，并把审批统一交给 Broker。`,
              chips: ["已读 4 个文件", "准备运行测试"],
              approval: { type: "Shell 命令", cmd: "pnpm test --filter @bot/harness" },
            },
            { role: "user", text: "先跑 harness 单测，如果有失败把日志贴回来，不要改 prod 配置。" },
            {
              role: "bot",
              name: "工程助手",
              html: `明白。我会在频道工作目录下执行测试，不涉及 <code>.env</code> 与远程密钥。`,
            },
          ],
        },
        personal: emptyThread(),
      },
    },
    {
      id: "review",
      name: "代码评审",
      avatar: "审",
      avatarClass: "codex",
      engine: "codex",
      model: "gpt-5.4-codex",
      subtitle: "只读审查",
      prompt: "只做代码审查，不修改文件。输出按严重程度分级。",
      cwd: "/Users/you/work/project/bot",
      threads: {
        work: {
          time: "昨天",
          preview: "已总结 3 个潜在问题",
          unread: 0,
          pinned: false,
          approvalPending: false,
          messages: [
            { role: "user", text: "看看 harness 的权限模型有没有漏洞。" },
            {
              role: "bot",
              name: "代码评审 · Codex",
              html: "发现 3 点：<strong>1.</strong> 审批超时策略需明确；<strong>2.</strong> SSE 重连应补快照；<strong>3.</strong> 路径遍历需校验 cwd。",
              chips: ["已读 12 个文件"],
            },
          ],
        },
        personal: emptyThread(),
      },
    },
    {
      id: "docs",
      name: "文档官",
      avatar: "文",
      avatarClass: "buddy",
      engine: "codebuddy",
      model: "default",
      subtitle: "文档与 PRD",
      prompt: "输出结构化中文文档，偏产品和研发协作。",
      cwd: "/Users/you/work/project/bot",
      threads: {
        work: {
          time: "周一",
          preview: "PRD 第二节已生成",
          unread: 0,
          pinned: false,
          approvalPending: false,
          messages: [
            { role: "user", text: "把 PRD 里的里程碑改写成表格。" },
            { role: "bot", name: "文档官 · CodeBuddy", html: "已在 <code>docs/PRD.md</code> 第二节补充 M0–M4 表格（原型演示）。" },
          ],
        },
        personal: emptyThread(),
      },
    },
    {
      id: "study",
      name: "学习笔记",
      avatar: "学",
      avatarClass: "neutral",
      engine: "codex",
      model: "auto",
      subtitle: "个人学习",
      prompt: "用简短中文解释概念，并给一例代码。",
      cwd: "~/notes",
      threads: {
        personal: {
          time: "11/18",
          preview: "Rust 所有权要点",
          unread: 0,
          pinned: false,
          approvalPending: false,
          messages: [
            { role: "user", text: "用三句话讲 Rust 所有权。" },
            {
              role: "bot",
              name: "学习笔记 · Codex",
              html: "每个值有唯一所有者；赋值/传参转移所有权；离开作用域则 drop。",
            },
          ],
        },
        work: emptyThread(),
      },
    },
  ];

  function emptyThread() {
    return { messages: [], preview: "暂无消息", time: "", unread: 0, pinned: false, approvalPending: false };
  }

  const DEFAULT_SETTINGS = {
    engines: {
      cursor: { path: "/usr/local/bin/cursor agent", status: "ok", statusLabel: "已登录" },
      codex: { path: "codex", status: "ok", statusLabel: "已安装" },
      codebuddy: { path: "", status: "warn", statusLabel: "未配置" },
    },
    port: 8799,
    dataDir: "~/.botmaestro",
    approvalTimeout: "5",
    theme: "system",
    analytics: false,
    language: "zh-CN",
    version: "0.1.0",
  };

  let state = {
    channels: [],
    bots: [],
    teams: [],
    settings: {},
    selectedChannelId: "work",
    selectedBotId: "eng",
    selectedTeamId: null,
    searchQuery: "",
    stopSimulated: false,
    harnessConnected: true,
    editingChannelId: null,
    editingTeamId: null,
  };

  function migrateLegacyBots(legacyBots) {
    const channels = structuredClone(DEFAULT_CHANNELS).map((c) => ({ ...c, teamIds: c.teamIds || [] }));
    const bots = legacyBots.map((b) => {
      const chId = b.channel || "work";
      const thread = {
        messages: b.messages || [],
        preview: b.preview || "暂无消息",
        time: b.time || "",
        unread: b.unread || 0,
        pinned: !!b.pinned,
        approvalPending: !!b.approvalPending,
      };
      const { channel, messages, preview, time, unread, pinned, approvalPending, ...rest } = b;
      const threads = { [chId]: thread };
      for (const c of channels) {
        if (c.id !== chId && c.botIds.includes(b.id)) threads[c.id] = emptyThread();
      }
      return { ...rest, threads };
    });
    for (const b of legacyBots) {
      const chId = b.channel || "work";
      const ch = channels.find((c) => c.id === chId);
      if (ch && !ch.botIds.includes(b.id)) ch.botIds.push(b.id);
    }
    return { version: 2, channels, bots, teams: [] };
  }

  function migrateV2ToV3(ws) {
    const teams = structuredClone(DEFAULT_TEAMS);
    const channels = (ws.channels || []).map((ch) => ({
      ...ch,
      teamIds:
        ch.teamIds ||
        (ch.id === "work" ? teams.map((t) => t.id) : []),
    }));
    for (const t of teams) {
      if (!t.threads) t.threads = {};
      for (const ch of channels) {
        if (ch.teamIds?.includes(t.id) && !t.threads[ch.id]) t.threads[ch.id] = emptyThread();
      }
    }
    return { version: WORKSPACE_VERSION, channels, bots: ws.bots || [], teams };
  }

  function loadWorkspace() {
    try {
      const raw = localStorage.getItem(STORAGE_WORKSPACE);
      if (raw) {
        const ws = JSON.parse(raw);
        if (ws.version === WORKSPACE_VERSION && ws.channels && ws.bots && ws.teams) return ws;
        if (ws.version === 2 && ws.channels && ws.bots) return migrateV2ToV3(ws);
      }
    } catch (_) {}
    try {
      const legacy = localStorage.getItem(STORAGE_BOTS_LEGACY);
      if (legacy) return migrateV2ToV3(migrateLegacyBots(JSON.parse(legacy)));
    } catch (_) {}
    return {
      version: WORKSPACE_VERSION,
      channels: structuredClone(DEFAULT_CHANNELS),
      bots: structuredClone(DEFAULT_BOTS),
      teams: structuredClone(DEFAULT_TEAMS),
    };
  }

  function saveWorkspace() {
    localStorage.setItem(
      STORAGE_WORKSPACE,
      JSON.stringify({
        version: WORKSPACE_VERSION,
        channels: state.channels,
        bots: state.bots,
        teams: state.teams,
      })
    );
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS);
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch (_) {}
    return structuredClone(DEFAULT_SETTINGS);
  }

  function saveSettings() {
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(state.settings));
  }

  function toast(message, type = "info") {
    let root = document.getElementById("toastRoot");
    if (!root) {
      root = document.createElement("div");
      root.id = "toastRoot";
      root.className = "toast-root";
      document.body.appendChild(root);
    }
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = message;
    root.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => el.remove(), 300);
    }, 2800);
  }

  function applyTheme(themeLight) {
    document.body.classList.toggle("theme-light", themeLight);
    localStorage.setItem(STORAGE_THEME, themeLight ? "light" : "dark");
    const btn = document.getElementById("themeToggle");
    if (btn) btn.textContent = themeLight ? "切换深色" : "切换浅色";
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_THEME);
    applyTheme(saved === "light");
    document.getElementById("themeToggle")?.addEventListener("click", () => {
      applyTheme(!document.body.classList.contains("theme-light"));
    });
  }

  function getChannel(id) {
    return state.channels.find((c) => c.id === id);
  }

  function getBot(id) {
    return state.bots.find((b) => b.id === id);
  }

  function getTeam(id) {
    return state.teams.find((t) => t.id === id);
  }

  function getTeamThread(team, channelId = state.selectedChannelId) {
    if (!team) return emptyThread();
    if (!team.threads) team.threads = {};
    if (!team.threads[channelId]) team.threads[channelId] = emptyThread();
    return team.threads[channelId];
  }

  function teamsInChannel(chId = state.selectedChannelId) {
    const ch = getChannel(chId);
    if (!ch) return [];
    const ids = ch.teamIds || [];
    return ids.map((id) => getTeam(id)).filter(Boolean);
  }

  function teamRoster(team) {
    if (!team) return { captain: null, members: [] };
    return {
      captain: getBot(team.captainBotId),
      members: (team.memberBotIds || []).map((id) => getBot(id)).filter(Boolean),
    };
  }

  function teamCaptainPrompt(team) {
    const { captain, members } = teamRoster(team);
    const lines = members.map((m) => `- ${m.name}（${m.id}）：${m.subtitle || engineLabel(m.engine)}`);
    return `你是小队「${team.name}」的队长（${captain?.name || "未知"}）。用户发给本小队的任务全部由你接收与拆解；你负责分派、汇总并回复用户。可用成员：\n${lines.join("\n")}`;
  }

  function getThread(bot, channelId = state.selectedChannelId) {
    if (!bot) return emptyThread();
    if (!bot.threads) bot.threads = {};
    if (!bot.threads[channelId]) bot.threads[channelId] = emptyThread();
    return bot.threads[channelId];
  }

  function effectiveCwd(channel, bot) {
    return channel?.cwd || bot?.cwd || "~";
  }

  function channelUnread(ch) {
    const fromBots = ch.botIds.reduce((n, id) => n + (getThread(getBot(id), ch.id).unread || 0), 0);
    const fromTeams = (ch.teamIds || []).reduce(
      (n, id) => n + (getTeamThread(getTeam(id), ch.id).unread || 0),
      0
    );
    return fromBots + fromTeams;
  }

  function botsInChannel(chId = state.selectedChannelId) {
    const ch = getChannel(chId);
    if (!ch) return [];
    return ch.botIds.map((id) => getBot(id)).filter(Boolean);
  }

  function engineLabel(engine) {
    return ENGINE_META[engine]?.label || engine;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatUserText(text) {
    return escapeHtml(text);
  }

  function closeAllPopovers() {
    ["modelMenu", "moreMenu", "ctxMenu", "teamCtxMenu", "channelCtxMenu"].forEach((id) => {
      document.getElementById(id)?.classList.add("hidden");
    });
  }

  function activeChatPeer() {
    if (state.selectedTeamId) {
      const team = getTeam(state.selectedTeamId);
      const captain = getBot(team?.captainBotId);
      return { kind: "team", team, captain, thread: getTeamThread(team) };
    }
    const bot = getBot(state.selectedBotId);
    return { kind: "bot", bot, captain: null, team: null, thread: getThread(bot) };
  }

  function renderChannelBar() {
    const bar = document.getElementById("channelBar");
    if (!bar) return;
    const tabs = state.channels
      .map((ch) => {
        const active = ch.id === state.selectedChannelId ? " active" : "";
        const unread = channelUnread(ch);
        const badge = unread > 0 ? `<span class="ch-unread">${unread}</span>` : "";
        return `<button type="button" class="channel-tab${active}" data-channel-id="${escapeHtml(ch.id)}" title="${escapeHtml(ch.sharedPrompt)}">${escapeHtml(ch.name)}${badge}</button>`;
      })
      .join("");
    bar.innerHTML = `${tabs}<button type="button" class="channel-tab channel-add" id="btnAddChannel" title="新建频道">+</button>`;
    bar.querySelectorAll("[data-channel-id]").forEach((btn) => {
      btn.addEventListener("click", () => selectChannel(btn.dataset.channelId));
      btn.addEventListener("contextmenu", (e) => openChannelContextMenu(e, btn.dataset.channelId));
    });
    document.getElementById("btnAddChannel")?.addEventListener("click", () => openChannelModal(null));
    const label = document.getElementById("currentChannelLabel");
    const ch = getChannel(state.selectedChannelId);
    if (label && ch) label.textContent = `${ch.name} 频道`;
  }

  function renderSidebar() {
    const listEl = document.getElementById("botList");
    if (!listEl) return;
    const q = state.searchQuery.trim().toLowerCase();
    const teams = teamsInChannel()
      .filter((team) => {
        if (!q) return true;
        const t = getTeamThread(team);
        const { captain, members } = teamRoster(team);
        const names = [team.name, captain?.name, ...members.map((m) => m.name), t.preview].filter(Boolean).join(" ");
        return names.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const pa = getTeamThread(a).pinned ? 1 : 0;
        const pb = getTeamThread(b).pinned ? 1 : 0;
        return pb - pa;
      });

    const bots = botsInChannel()
      .filter((b) => {
        if (!q) return true;
        const t = getThread(b);
        return b.name.toLowerCase().includes(q) || t.preview.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const pa = getThread(a).pinned ? 1 : 0;
        const pb = getThread(b).pinned ? 1 : 0;
        return pb - pa;
      });

    const teamHtml = teams
      .map((team) => {
        const t = getTeamThread(team);
        const { captain, members } = teamRoster(team);
        const active = team.id === state.selectedTeamId ? " active" : "";
        const unread = t.unread > 0 ? `<span class="unread">${t.unread}</span>` : "";
        const dot = active ? `<span class="badge-dot" title="在线"></span>` : "";
        const roster = `队长 ${captain?.name || "—"} · 成员 ${members.length}`;
        return `<article class="bot-item team-item${active}" data-team-id="${team.id}" tabindex="0">
          <div class="avatar team-avatar" aria-hidden="true">${escapeHtml(team.avatar)}${dot}</div>
          <div class="bot-meta">
            <div class="bot-row">
              <span class="bot-name">${escapeHtml(team.name)}<span class="team-tag">小队</span>${t.pinned ? " 📌" : ""}</span>
              <span class="bot-time">${escapeHtml(t.time || "—")}</span>
            </div>
            <p class="bot-preview">${escapeHtml(t.preview)}</p>
            <span class="bot-engine">${escapeHtml(roster)}</span>
          </div>
          ${unread}
        </article>`;
      })
      .join("");

    const botHtml = bots
      .map((b) => {
        const t = getThread(b);
        const active = !state.selectedTeamId && b.id === state.selectedBotId ? " active" : "";
        const unread = t.unread > 0 ? `<span class="unread">${t.unread}</span>` : "";
        const dot = active ? `<span class="badge-dot" title="在线"></span>` : "";
        const avClass = b.avatarClass === "neutral" ? "" : ` ${b.avatarClass}`;
        const avStyle =
          b.avatarClass === "neutral" ? ' style="background:linear-gradient(145deg,#64748b,#475569)"' : "";
        return `<article class="bot-item${active}" data-bot-id="${b.id}" tabindex="0">
          <div class="avatar${avClass}"${avStyle} aria-hidden="true">${escapeHtml(b.avatar)}${dot}</div>
          <div class="bot-meta">
            <div class="bot-row">
              <span class="bot-name">${escapeHtml(b.name)}${t.pinned ? " 📌" : ""}</span>
              <span class="bot-time">${escapeHtml(t.time || "—")}</span>
            </div>
            <p class="bot-preview">${escapeHtml(t.preview)}</p>
            <span class="bot-engine">${escapeHtml(engineLabel(b.engine))}</span>
          </div>
          ${unread}
        </article>`;
      })
      .join("");

  const sections = [];
    if (teamHtml) sections.push(`<p class="list-section-label">小队</p>${teamHtml}`);
    if (botHtml) sections.push(`<p class="list-section-label">Bot</p>${botHtml}`);
    listEl.innerHTML =
      sections.join("") || `<p class="empty-channel">本频道暂无小队或 Bot，点「管理频道」或「新建小队」添加</p>`;

    listEl.querySelectorAll("[data-team-id]").forEach((el) => {
      el.addEventListener("click", () => selectTeam(el.dataset.teamId));
      el.addEventListener("contextmenu", (e) => openTeamContextMenu(e, el.dataset.teamId));
    });
    listEl.querySelectorAll("[data-bot-id]").forEach((el) => {
      el.addEventListener("click", () => selectBot(el.dataset.botId));
      el.addEventListener("contextmenu", (e) => openContextMenu(e, el.dataset.botId));
    });
    renderChannelBar();
  }

  function selectChannel(id, silent = false) {
    if (!getChannel(id)) return;
    const prev = state.selectedChannelId;
    state.selectedChannelId = id;
    const ch = getChannel(id);
    const teamOk = state.selectedTeamId && (ch.teamIds || []).includes(state.selectedTeamId);
    const botOk = state.selectedBotId && ch.botIds.includes(state.selectedBotId);
    if (!teamOk && !botOk) {
      state.selectedTeamId = (ch.teamIds || [])[0] || null;
      state.selectedBotId = state.selectedTeamId ? "" : ch.botIds[0] || "";
    }
    closeAllPopovers();
    renderChannelBar();
    renderSidebar();
    if (state.selectedTeamId) selectTeam(state.selectedTeamId);
    else if (state.selectedBotId) selectBot(state.selectedBotId);
    else {
      document.getElementById("messages").innerHTML = `<p class="empty-channel" style="padding:24px">选择小队或 Bot 开始对话</p>`;
      renderDetail();
    }
    if (!silent && prev !== id) toast(`已切换到「${ch.name}」频道`, "info");
  }

  function selectBot(id) {
    const ch = getChannel(state.selectedChannelId);
    if (!ch?.botIds.includes(id)) return;
    state.selectedBotId = id;
    state.selectedTeamId = null;
    const bot = getBot(id);
    const t = getThread(bot);
    t.unread = 0;
    saveWorkspace();
    state.stopSimulated = false;
    closeAllPopovers();
    renderSidebar();
    renderChatHeader();
    renderMessages();
    renderDetail();
  }

  function selectTeam(id) {
    const ch = getChannel(state.selectedChannelId);
    if (!ch?.teamIds?.includes(id)) return;
    const team = getTeam(id);
    if (!team) return;
    state.selectedTeamId = id;
    state.selectedBotId = "";
    const t = getTeamThread(team);
    t.unread = 0;
    saveWorkspace();
    state.stopSimulated = false;
    closeAllPopovers();
    renderSidebar();
    renderChatHeader();
    renderMessages();
    renderDetail();
  }

  function renderChatHeader() {
    const ch = getChannel(state.selectedChannelId);
    const peer = activeChatPeer();
    const bot = peer.kind === "team" ? peer.captain : peer.bot;
    if (!bot || !ch) return;
    const meta = ENGINE_META[bot.engine] || ENGINE_META.cursor;
    const titleEl = document.getElementById("chatTitle");
    const sub = document.getElementById("chatSubtitle");
    if (peer.kind === "team" && peer.team) {
      const members = teamRoster(peer.team).members;
      titleEl.textContent = peer.team.name;
      if (sub) {
        sub.textContent = `队长 ${bot.name} · ${members.length} 名成员 · ${ch.name} 频道`;
      }
    } else {
      titleEl.textContent = bot.name;
      if (sub) sub.textContent = `${bot.subtitle} · ${ch.name} 频道`;
    }
    const pill = document.getElementById("enginePill");
    pill.className = `engine-pill ${meta.pillClass}`;
    const pillLabel = peer.kind === "team" ? `队长 · ${engineLabel(bot.engine)}` : engineLabel(bot.engine);
    pill.innerHTML = `<i data-lucide="${peer.kind === "team" ? "users" : meta.icon}" width="12"></i> ${pillLabel}`;
    document.getElementById("modelSelectBtn").innerHTML = `${escapeHtml(bot.model)} <i data-lucide="chevron-down" width="14"></i>`;
    const dot = document.querySelector("#harnessStatus .dot");
    if (dot) {
      dot.style.background = state.harnessConnected ? "var(--success)" : "var(--danger)";
      dot.style.boxShadow = state.harnessConnected ? "0 0 8px var(--success)" : "none";
    }
    const label = document.getElementById("harnessStatusLabel");
    if (label) label.textContent = state.harnessConnected ? "已连接" : "已断开";
    window.lucide?.createIcons();
  }

  function renderMessages() {
    const peer = activeChatPeer();
    const bot = peer.kind === "team" ? peer.captain : peer.bot;
    const box = document.getElementById("messages");
    if (!bot || !box) return;
    const t = peer.thread;
    const team = peer.team;

    box.innerHTML = t.messages
      .map((m, idx) => {
        if (m.role === "user") {
          return `<div class="msg user"><div class="msg-avatar">我</div><div class="msg-body"><div class="msg-name">你</div><div class="bubble">${formatUserText(m.text)}</div></div></div>`;
        }
        const memberBot = m.teamMeta?.memberId ? getBot(m.teamMeta.memberId) : null;
        const msgAvatar = memberBot?.avatar || (team && !m.teamMeta?.memberId ? team.avatar : bot.avatar);
        const chips =
          m.chips?.length > 0
            ? `<div class="tool-chips">${m.chips
                .map((c, i) => `<span class="chip${i === 1 && t.approvalPending ? " spin" : ""}">${escapeHtml(c)}</span>`)
                .join("")}</div>`
            : "";
        let approval = "";
        if (m.approval && t.approvalPending) {
          approval = `<div class="approval" data-approval-idx="${idx}">
            <div class="approval-header"><i data-lucide="shield-alert" width="16"></i> 需要你的批准 · ${escapeHtml(m.approval.type)}</div>
            <div class="approval-body">将在频道工作目录执行。拒绝后 Agent 会改用只读分析。
              <pre class="approval-cmd">${escapeHtml(m.approval.cmd)}</pre>
              <div class="approval-actions">
                <button class="btn-allow" type="button" data-action="allow">允许</button>
                <button class="btn-once" type="button" data-action="once">仅允许一次</button>
                <button class="btn-deny" type="button" data-action="deny">拒绝</button>
              </div>
            </div>
          </div>`;
        } else if (m.approval && m.approvalResolved) {
          approval = `<div class="approval resolved"><div class="approval-header">${escapeHtml(m.approvalResolved)}</div></div>`;
        }
        const avClass = memberBot ? "" : team && !m.teamMeta?.memberId ? " team-msg-avatar" : "";
        return `<div class="msg"><div class="msg-avatar${avClass}">${escapeHtml(msgAvatar)}</div><div class="msg-body"><div class="msg-name">${escapeHtml(m.name)}</div><div class="bubble">${m.html}${chips}${approval}</div></div></div>`;
      })
      .join("") ||
      `<p class="empty-channel" style="padding:24px">${
        team
          ? "发给本小队的任务由队长接收，并在本频道独立保存"
          : "在本频道与此 Bot 的对话将单独保存"
      }</p>`;

    box.querySelectorAll(".approval [data-action]").forEach((btn) => {
      btn.addEventListener("click", () => handleApproval(btn.dataset.action));
    });
    window.lucide?.createIcons();
    box.scrollTop = box.scrollHeight;
  }

  function handleApproval(action) {
    const peer = activeChatPeer();
    const bot = peer.kind === "team" ? peer.captain : peer.bot;
    if (!bot) return;
    const t = peer.thread;
    const msg = t.messages.find((m) => m.approval);
    if (!msg) return;
    t.approvalPending = false;
    const labels = { allow: "已允许 · 正在执行", once: "已允许一次 · 正在执行", deny: "已拒绝 · 改为只读" };
    msg.approvalResolved = labels[action] || "已处理";
    if (action !== "deny") {
      t.messages.push({
        role: "bot",
        name: bot.name,
        html: "测试命令已执行（原型模拟）。<code>12 passed</code>，无失败。",
        chips: ["命令完成"],
      });
      t.preview = "测试已通过";
    } else {
      t.messages.push({ role: "bot", name: bot.name, html: "好的，我将仅做只读分析，不执行 shell。" });
      t.preview = "已切换只读模式";
    }
    t.time = "刚刚";
    saveWorkspace();
    toast(labels[action], action === "deny" ? "warn" : "success");
    renderSidebar();
    renderMessages();
  }

  function renderDetail() {
    const peer = activeChatPeer();
    const bot = peer.kind === "team" ? peer.captain : peer.bot;
    const team = peer.team;
    const ch = getChannel(state.selectedChannelId);
    const panel = document.getElementById("detailPanel");
    if (!panel) return;
    const s = state.settings;
    if (!ch) {
      panel.innerHTML = `<h3>频道</h3><p class="detail-value">请选择一个频道</p>`;
      return;
    }
    let focusSection = "";
    if (team) {
      const { captain, members } = teamRoster(team);
      const memberList = members.map((m) => `· ${m.name}`).join("<br/>") || "（无）";
      focusSection = `
      <div class="detail-section">
        <div class="detail-label">小队 · ${escapeHtml(team.name)}</div>
        <p class="detail-value">队长：<strong>${escapeHtml(captain?.name || "—")}</strong>（${escapeHtml(engineLabel(captain?.engine || "cursor"))}）</p>
        <p class="detail-value" style="margin-top:6px">成员：<br/>${memberList}</p>
        <p class="detail-value" style="margin-top:8px;font-size:12px;color:var(--text-dim)">用户消息由队长统一接收；Harness 向队长注入协调指令。</p>
        <button type="button" class="btn-outline" id="btnEditTeamInline" style="margin-top:8px;width:100%;padding:8px;border-radius:8px;cursor:pointer;background:var(--bg-hover);border:1px solid var(--border);color:var(--text-muted);font-family:inherit">编辑小队…</button>
      </div>
      <div class="detail-section"><div class="detail-label">队长有效指令（摘要）</div><p class="detail-value">${escapeHtml(teamCaptainPrompt(team).slice(0, 160))}…</p></div>`;
    } else if (bot) {
      focusSection = `<div class="detail-section"><div class="detail-label">Bot 系统指令</div><p class="detail-value">${escapeHtml(bot.prompt)}</p></div>
      <div class="detail-section"><div class="detail-label">Bot 默认目录</div><div class="path-box">${escapeHtml(bot.cwd)}</div></div>`;
    }
    panel.innerHTML = `
      <h3>频道 · ${escapeHtml(ch.name)}</h3>
      <div class="detail-section">
        <div class="detail-label">频道共享指令</div>
        <p class="detail-value">${escapeHtml(ch.sharedPrompt)}</p>
        <button type="button" class="btn-outline" id="btnEditChannelInline" style="margin-top:8px;width:100%;padding:8px;border-radius:8px;cursor:pointer;background:var(--bg-hover);border:1px solid var(--border);color:var(--text-muted);font-family:inherit">管理频道…</button>
      </div>
      <div class="detail-section"><div class="detail-label">有效工作目录</div><div class="path-box">${escapeHtml(effectiveCwd(ch, bot))}</div></div>
      <div class="detail-section"><div class="detail-label">本频道阵容</div><p class="detail-value">${(ch.teamIds || []).length} 个小队 · ${ch.botIds.length} 个 Bot · 会话彼此独立</p></div>
      ${focusSection}
      <div class="detail-section"><div class="detail-label">引擎状态</div>
        <div class="engine-cards">
          ${["cursor", "codex", "codebuddy"]
            .map((key) => {
              const e = s.engines[key];
              return `<div class="engine-card ${e.status === "ok" ? "ok" : "warn"}"><span>${engineLabel(key)}</span><span class="status-tag ${e.status}">${escapeHtml(e.statusLabel)}</span></div>`;
            })
            .join("")}
        </div>
      </div>`;
    document.getElementById("btnEditChannelInline")?.addEventListener("click", () => openChannelModal(ch.id));
    document.getElementById("btnEditTeamInline")?.addEventListener("click", () => openTeamModal(team?.id));
  }

  function simulateTeamTurn(team, t, userText) {
    const { captain, members } = teamRoster(team);
    if (!captain) return;
    const chName = escapeHtml(getChannel(state.selectedChannelId)?.name || "频道");
    t.messages.push({
      role: "bot",
      name: `${team.name} · 队长 ${captain.name}`,
      html: `【${chName}】队长已接单：<em>${escapeHtml(userText.slice(0, 48))}${userText.length > 48 ? "…" : ""}</em>。<br/>计划：${members.map((m) => escapeHtml(m.name)).join(" → ") || "（无成员，自行完成）"}。`,
      chips: ["队长协调", members.length ? `分派 ×${members.length}` : "独立完成"],
    });
    t.preview = "队长：已分派任务";
    members.slice(0, 2).forEach((m, i) => {
      setTimeout(() => {
        t.messages.push({
          role: "bot",
          name: `${m.name} · 成员`,
          html: `【成员回报 · 模拟】已完成子任务 ${i + 1}，等待队长汇总。`,
          chips: ["成员完成"],
          teamMeta: { memberId: m.id },
        });
        t.preview = `成员 ${m.name} 已回报`;
        saveWorkspace();
        renderSidebar();
        renderMessages();
      }, 700 + i * 600);
    });
    setTimeout(() => {
      t.messages.push({
        role: "bot",
        name: `${team.name} · 队长 ${captain.name}`,
        html: "队长汇总：成员结果已合并。正式版将由 Harness 依次唤起各 Bot 引擎并流式回传。",
        chips: ["汇总完成"],
      });
      t.preview = "队长：汇总完成";
      saveWorkspace();
      renderSidebar();
      renderMessages();
    }, 700 + members.length * 600 + 500);
  }

  function sendMessage() {
    const input = document.getElementById("composerInput");
    const peer = activeChatPeer();
    const bot = peer.kind === "team" ? peer.captain : peer.bot;
    const team = peer.team;
    if (!input || !bot) return;
    const text = input.value.trim();
    if (!text) {
      toast("请输入消息", "warn");
      return;
    }
    const t = peer.thread;
    t.messages.push({ role: "user", text });
    t.preview = text.slice(0, 24) + (text.length > 24 ? "…" : "");
    t.time = "刚刚";
    input.value = "";
    saveWorkspace();
    renderSidebar();
    renderMessages();
    toast(team ? "已发给队长（模拟小队 turn）" : "已发送（模拟 Harness turn）", "info");
    if (team) {
      setTimeout(() => {
        simulateTeamTurn(team, t, text);
        saveWorkspace();
        renderSidebar();
        renderMessages();
      }, 600);
      return;
    }
    setTimeout(() => {
      t.messages.push({
        role: "bot",
        name: `${bot.name} · ${engineLabel(bot.engine)}`,
        html: `【${escapeHtml(getChannel(state.selectedChannelId)?.name || "频道")}】收到你的消息——<strong>原型自动回复</strong>。`,
      });
      t.preview = "已回复";
      saveWorkspace();
      renderSidebar();
      renderMessages();
    }, 900);
  }

  function openTeamModal(teamId) {
    state.editingTeamId = teamId;
    const isNew = !teamId;
    const team = isNew
      ? {
          id: `team_${Date.now()}`,
          name: "",
          avatar: "队",
          subtitle: "",
          captainBotId: state.bots[0]?.id || "",
          memberBotIds: [],
        }
      : structuredClone(getTeam(teamId));
    document.getElementById("teamModalTitle").textContent = isNew ? "新建小队" : `编辑 · ${team.name}`;
    document.getElementById("teamName").value = team.name;
    document.getElementById("teamSubtitle").value = team.subtitle || "";
    const captainSel = document.getElementById("teamCaptain");
    captainSel.innerHTML = state.bots
      .map(
        (b) =>
          `<option value="${escapeHtml(b.id)}" ${b.id === team.captainBotId ? "selected" : ""}>${escapeHtml(b.name)}</option>`
      )
      .join("");
    const membersEl = document.getElementById("teamMembers");
    membersEl.innerHTML = state.bots
      .filter((b) => b.id !== team.captainBotId)
      .map(
        (b) =>
          `<label class="roster-item"><input type="checkbox" name="team-member" value="${escapeHtml(b.id)}" ${team.memberBotIds.includes(b.id) ? "checked" : ""} /> ${escapeHtml(b.name)}</label>`
      )
      .join("");
    captainSel.onchange = () => {
      const cap = captainSel.value;
      membersEl.innerHTML = state.bots
        .filter((b) => b.id !== cap)
        .map(
          (b) =>
            `<label class="roster-item"><input type="checkbox" name="team-member" value="${escapeHtml(b.id)}" ${team.memberBotIds.includes(b.id) ? "checked" : ""} /> ${escapeHtml(b.name)}</label>`
        )
        .join("");
    };
    const form = document.getElementById("formTeam");
    form.dataset.editingId = team.id;
    form.dataset.isNew = isNew ? "1" : "0";
    openModal("modalTeam");
  }

  function saveTeamFromForm(e) {
    e.preventDefault();
    const form = e.target;
    const id = form.dataset.editingId;
    const isNew = form.dataset.isNew === "1";
    const name = String(form.querySelector("#teamName").value || "").trim() || "未命名小队";
    const subtitle = String(form.querySelector("#teamSubtitle").value || "").trim() || "队长协调成员";
    const captainBotId = form.querySelector("#teamCaptain").value;
    const memberBotIds = [...form.querySelectorAll('input[name="team-member"]:checked')].map((el) => el.value);
    if (!captainBotId) {
      toast("请选择队长 Bot", "warn");
      return;
    }
    if (memberBotIds.includes(captainBotId)) {
      toast("队长不能同时列为成员", "warn");
      return;
    }
    const avatar = name.slice(0, 1) || "队";
    if (isNew) {
      const team = {
        id,
        name,
        avatar,
        subtitle,
        captainBotId,
        memberBotIds,
        threads: {},
      };
      getTeamThread(team, state.selectedChannelId);
      state.teams.push(team);
      const ch = getChannel(state.selectedChannelId);
      if (ch) {
        if (!ch.teamIds) ch.teamIds = [];
        if (!ch.teamIds.includes(id)) ch.teamIds.push(id);
      }
    } else {
      const team = getTeam(id);
      if (team) Object.assign(team, { name, avatar, subtitle, captainBotId, memberBotIds });
    }
    saveWorkspace();
    closeModal("modalTeam");
    if (isNew) selectTeam(id);
    else {
      renderSidebar();
      renderChatHeader();
      renderDetail();
    }
    toast(isNew ? `已创建「${name}」` : "小队已保存", "success");
  }

  function openTeamContextMenu(e, teamId) {
    e.preventDefault();
    const menu = document.getElementById("teamCtxMenu");
    if (!menu) return;
    menu.dataset.teamId = teamId;
    menu.style.left = `${Math.min(e.clientX, window.innerWidth - 200)}px`;
    menu.style.top = `${Math.min(e.clientY, window.innerHeight - 260)}px`;
    menu.classList.remove("hidden");
  }

  function handleTeamContextAction(action) {
    const id = document.getElementById("teamCtxMenu")?.dataset.teamId;
    const team = getTeam(id);
    const ch = getChannel(state.selectedChannelId);
    if (!team || !ch) return;
    closeAllPopovers();
    const t = getTeamThread(team);
    if (action === "pin") {
      t.pinned = !t.pinned;
      toast(t.pinned ? "已在当前频道置顶小队" : "已取消置顶", "info");
    } else if (action === "unread") {
      t.unread = t.unread ? 0 : 1;
      toast(t.unread ? "已标为未读" : "已标为已读", "info");
    } else if (action === "edit") {
      openTeamModal(id);
      return;
    } else if (action === "remove") {
      ch.teamIds = (ch.teamIds || []).filter((x) => x !== id);
      if (state.selectedTeamId === id) {
        state.selectedTeamId = null;
        state.selectedBotId = ch.botIds[0] || "";
      }
      toast("已从本频道移除小队（定义仍保留）", "info");
    } else if (action === "delete") {
      if (!confirm(`确定删除小队「${team.name}」？将从所有频道移除。`)) return;
      state.teams = state.teams.filter((x) => x.id !== id);
      for (const c of state.channels) c.teamIds = (c.teamIds || []).filter((x) => x !== id);
      if (state.selectedTeamId === id) {
        state.selectedTeamId = null;
        state.selectedBotId = ch.botIds[0] || "";
      }
      toast("小队已删除", "warn");
    }
    saveWorkspace();
    if (state.selectedTeamId) selectTeam(state.selectedTeamId);
    else if (state.selectedBotId) selectBot(state.selectedBotId);
    else {
      renderSidebar();
      renderMessages();
      renderDetail();
    }
  }

  function openContextMenu(e, botId) {
    e.preventDefault();
    const menu = document.getElementById("ctxMenu");
    if (!menu) return;
    menu.dataset.botId = botId;
    menu.style.left = `${Math.min(e.clientX, window.innerWidth - 200)}px`;
    menu.style.top = `${Math.min(e.clientY, window.innerHeight - 240)}px`;
    menu.classList.remove("hidden");
  }

  function openChannelContextMenu(e, channelId) {
    e.preventDefault();
    const menu = document.getElementById("channelCtxMenu");
    if (!menu) return;
    menu.dataset.channelId = channelId;
    menu.style.left = `${Math.min(e.clientX, window.innerWidth - 180)}px`;
    menu.style.top = `${Math.min(e.clientY, 120)}px`;
    menu.classList.remove("hidden");
  }

  function handleContextAction(action) {
    const id = document.getElementById("ctxMenu")?.dataset.botId;
    const bot = getBot(id);
    const ch = getChannel(state.selectedChannelId);
    if (!bot || !ch) return;
    closeAllPopovers();
    const t = getThread(bot);
    if (action === "pin") {
      t.pinned = !t.pinned;
      toast(t.pinned ? "已在当前频道置顶" : "已取消置顶", "info");
    } else if (action === "unread") {
      t.unread = t.unread ? 0 : 1;
      toast(t.unread ? "已标为未读" : "已标为已读", "info");
    } else if (action === "remove") {
      ch.botIds = ch.botIds.filter((x) => x !== id);
      if (state.selectedBotId === id) state.selectedBotId = ch.botIds[0] || "";
      toast("已从本频道移除（Bot 仍保留）", "info");
    } else if (action === "duplicate") {
      const copy = structuredClone(bot);
      copy.id = `bot_${Date.now()}`;
      copy.name = bot.name + " 副本";
      copy.threads = { [ch.id]: { ...emptyThread(), messages: structuredClone(t.messages) } };
      state.bots.push(copy);
      ch.botIds.push(copy.id);
      toast("已复制到本频道", "success");
    } else if (action === "delete") {
      if (!confirm(`确定删除「${bot.name}」？将从所有频道移除。`)) return;
      state.bots = state.bots.filter((b) => b.id !== id);
      for (const c of state.channels) c.botIds = c.botIds.filter((x) => x !== id);
      if (state.selectedBotId === id) state.selectedBotId = ch.botIds[0] || "";
      toast("已删除", "warn");
    }
    saveWorkspace();
    if (state.selectedBotId) selectBot(state.selectedBotId);
    else {
      renderSidebar();
      renderMessages();
      renderDetail();
    }
  }

  function handleChannelContextAction(action) {
    const id = document.getElementById("channelCtxMenu")?.dataset.channelId;
    const ch = getChannel(id);
    if (!ch) return;
    closeAllPopovers();
    if (action === "edit") openChannelModal(id);
    else if (action === "delete") {
      if (state.channels.length <= 1) {
        toast("至少保留一个频道", "warn");
        return;
      }
      if (!confirm(`删除频道「${ch.name}」？频道内对话记录将丢失。`)) return;
      state.channels = state.channels.filter((c) => c.id !== id);
      if (state.selectedChannelId === id) state.selectedChannelId = state.channels[0].id;
      saveWorkspace();
      selectChannel(state.selectedChannelId);
      toast("频道已删除", "warn");
    }
  }

  function openModal(id) {
    document.getElementById(id)?.classList.remove("hidden");
    document.body.classList.add("modal-open");
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add("hidden");
    if (!document.querySelector(".modal:not(.hidden)")) document.body.classList.remove("modal-open");
  }

  function openChannelModal(channelId) {
    state.editingChannelId = channelId;
    const isNew = !channelId;
    const ch = isNew
      ? { id: `ch_${Date.now()}`, name: "", sharedPrompt: "", cwd: "/Users/you/work/project/bot", botIds: [], teamIds: [] }
      : structuredClone(getChannel(channelId));
    document.getElementById("channelModalTitle").textContent = isNew ? "新建频道" : `编辑 · ${ch.name}`;
    document.getElementById("chName").value = ch.name;
    document.getElementById("chPrompt").value = ch.sharedPrompt;
    document.getElementById("chCwd").value = ch.cwd;
    const roster = document.getElementById("chRoster");
    roster.innerHTML = state.bots
      .map(
        (b) => `<label class="roster-item"><input type="checkbox" name="roster" value="${escapeHtml(b.id)}" ${ch.botIds.includes(b.id) ? "checked" : ""} /> ${escapeHtml(b.name)}</label>`
      )
      .join("");
    const teamRosterEl = document.getElementById("chTeamRoster");
    if (teamRosterEl) {
      teamRosterEl.innerHTML = state.teams
        .map(
          (t) =>
            `<label class="roster-item"><input type="checkbox" name="team-roster" value="${escapeHtml(t.id)}" ${(ch.teamIds || []).includes(t.id) ? "checked" : ""} /> ${escapeHtml(t.name)}</label>`
        )
        .join("") || `<p class="detail-value">暂无小队，请先「新建小队」</p>`;
    }
    document.getElementById("formChannel").dataset.editingId = ch.id;
    document.getElementById("formChannel").dataset.isNew = isNew ? "1" : "0";
    openModal("modalChannel");
  }

  function saveChannelFromForm(e) {
    e.preventDefault();
    const form = e.target;
    const id = form.dataset.editingId;
    const isNew = form.dataset.isNew === "1";
    const name = String(form.querySelector("#chName").value || "").trim() || "未命名频道";
    const sharedPrompt = form.querySelector("#chPrompt").value;
    const cwd = form.querySelector("#chCwd").value;
    const botIds = [...form.querySelectorAll('input[name="roster"]:checked')].map((el) => el.value);
    const teamIds = [...form.querySelectorAll('input[name="team-roster"]:checked')].map((el) => el.value);
    if (botIds.length === 0 && teamIds.length === 0) {
      toast("请至少选择一个小队或 Bot", "warn");
      return;
    }
    if (isNew) {
      state.channels.push({ id, name, sharedPrompt, cwd, botIds, teamIds });
      state.selectedChannelId = id;
    } else {
      const ch = getChannel(id);
      if (ch) Object.assign(ch, { name, sharedPrompt, cwd, botIds, teamIds });
    }
    for (const bid of botIds) {
      const bot = getBot(bid);
      if (bot) getThread(bot, id);
    }
    for (const tid of teamIds) {
      const team = getTeam(tid);
      if (team) getTeamThread(team, id);
    }
    saveWorkspace();
    closeModal("modalChannel");
    selectChannel(isNew ? id : state.selectedChannelId);
    toast(isNew ? `已创建「${name}」` : "频道已保存", "success");
  }

  function renderModelMenu() {
    const peer = activeChatPeer();
    const bot = peer.kind === "team" ? peer.captain : peer.bot;
    const menu = document.getElementById("modelMenu");
    if (!bot || !menu) return;
    const models = ENGINE_META[bot.engine]?.models || ["auto"];
    menu.innerHTML = models
      .map(
        (m) => `<button type="button" class="menu-item${m === bot.model ? " active" : ""}" data-model="${escapeHtml(m)}">${escapeHtml(m)}</button>`
      )
      .join("");
    menu.querySelectorAll("[data-model]").forEach((btn) => {
      btn.addEventListener("click", () => {
        bot.model = btn.dataset.model;
        saveWorkspace();
        closeAllPopovers();
        renderChatHeader();
        toast(`模型已切换为 ${bot.model}`, "info");
      });
    });
  }

  function createBotFromForm(fd, channelId) {
    const engine = fd.get("engine");
    const name = String(fd.get("name") || "新 Bot").trim();
    const id = `bot_${Date.now()}`;
    const ch = getChannel(channelId);
    const bot = {
      id,
      name,
      avatar: name.slice(0, 1),
      avatarClass: engine === "codebuddy" ? "buddy" : engine === "cursor" ? "cursor" : "codex",
      engine,
      model: String(fd.get("model") || "auto"),
      subtitle: `新建 · ${engineLabel(engine)}`,
      prompt: String(fd.get("prompt") || ""),
      cwd: String(fd.get("cwd") || ch?.cwd || "~/"),
      threads: {},
    };
    getThread(bot, channelId).messages.push({
      role: "bot",
      name: `${name} · ${engineLabel(engine)}`,
      html: `你好，我已加入「${escapeHtml(ch?.name || "频道")}」频道。`,
    });
    getThread(bot, channelId).preview = "新建会话";
    getThread(bot, channelId).time = "刚刚";
    state.bots.push(bot);
    if (ch && !ch.botIds.includes(id)) ch.botIds.push(id);
    return id;
  }

  function bindHome() {
    document.getElementById("searchInput")?.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderSidebar();
    });
    document.getElementById("btnEditChannel")?.addEventListener("click", () => openChannelModal(state.selectedChannelId));
    document.getElementById("btnNewBot")?.addEventListener("click", () => openModal("modalNewBot"));
    document.getElementById("btnNewTeam")?.addEventListener("click", () => openTeamModal(null));
    document.getElementById("btnSettings")?.addEventListener("click", () => {
      openModal("modalSettings");
      initSettingsPanels(document.getElementById("modalSettings"));
    });

    document.getElementById("modelSelectBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = document.getElementById("modelMenu");
      const open = menu.classList.contains("hidden");
      closeAllPopovers();
      if (open) {
        renderModelMenu();
        const rect = e.currentTarget.getBoundingClientRect();
        menu.style.top = `${rect.bottom + 6}px`;
        menu.style.left = `${rect.left}px`;
        menu.classList.remove("hidden");
      }
    });

    document.getElementById("btnMore")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = document.getElementById("moreMenu");
      const open = menu.classList.contains("hidden");
      closeAllPopovers();
      if (open) {
        const rect = e.currentTarget.getBoundingClientRect();
        menu.style.top = `${rect.bottom + 6}px`;
        menu.style.right = `${window.innerWidth - rect.right}px`;
        menu.style.left = "auto";
        menu.classList.remove("hidden");
      }
    });

    document.getElementById("moreMenu")?.querySelectorAll("[data-more]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const peer = activeChatPeer();
        const bot = peer.kind === "team" ? peer.captain : peer.bot;
        const t = peer.thread;
        if (btn.dataset.more === "interrupt") {
          state.stopSimulated = true;
          toast("已请求中断", "warn");
        } else if (btn.dataset.more === "clear" && bot) {
          t.messages = [];
          t.preview = "暂无消息";
          saveWorkspace();
          renderMessages();
          renderSidebar();
          toast("已清空本频道会话", "info");
        } else if (btn.dataset.more === "export") {
          const ch = getChannel(state.selectedChannelId);
          console.log("export", { channel: ch, bot, thread: t });
          toast("已导出到控制台", "success");
        }
        closeAllPopovers();
      });
    });

    document.getElementById("btnStop")?.addEventListener("click", () => toast("生成已停止", "warn"));
    document.getElementById("harnessStatus")?.addEventListener("click", () => {
      state.harnessConnected = !state.harnessConnected;
      renderChatHeader();
      toast(state.harnessConnected ? "Harness 已连接" : "已断开", "info");
    });
    document.getElementById("btnSend")?.addEventListener("click", sendMessage);
    document.getElementById("composerInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    document.querySelectorAll("[data-attach]").forEach((btn) => {
      btn.addEventListener("click", () => toast("附件：正式版将上传到 Harness", "info"));
    });
    document.querySelectorAll("[data-mic]").forEach((btn) => {
      btn.addEventListener("click", () => toast("语音：v1.0 范围外", "info"));
    });

    document.getElementById("ctxMenu")?.querySelectorAll("[data-ctx]").forEach((btn) => {
      btn.addEventListener("click", () => handleContextAction(btn.dataset.ctx));
    });
    document.getElementById("channelCtxMenu")?.querySelectorAll("[data-ch-ctx]").forEach((btn) => {
      btn.addEventListener("click", () => handleChannelContextAction(btn.dataset.chCtx));
    });
    document.getElementById("teamCtxMenu")?.querySelectorAll("[data-team-ctx]").forEach((btn) => {
      btn.addEventListener("click", () => handleTeamContextAction(btn.dataset.teamCtx));
    });

    document.getElementById("formTeam")?.addEventListener("submit", saveTeamFromForm);

    document.querySelectorAll("[data-close-modal]").forEach((el) => {
      el.addEventListener("click", () => closeModal(el.dataset.closeModal));
    });

    document.getElementById("btnMinimize")?.addEventListener("click", () => {
      document.querySelector(".window")?.classList.toggle("minimized");
    });
    document.getElementById("btnMaximize")?.addEventListener("click", () => {
      document.querySelector(".window")?.classList.toggle("maximized");
    });

    document.getElementById("formNewBot")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = createBotFromForm(new FormData(e.target), state.selectedChannelId);
      saveWorkspace();
      closeModal("modalNewBot");
      selectBot(id);
      toast("Bot 已创建并加入当前频道", "success");
      e.target.reset();
    });

    document.getElementById("formChannel")?.addEventListener("submit", saveChannelFromForm);

    ["modelMenu", "moreMenu", "ctxMenu", "teamCtxMenu", "channelCtxMenu"].forEach((id) => {
      document.getElementById(id)?.addEventListener("click", (e) => e.stopPropagation());
    });

    document.addEventListener("click", (e) => {
      if (e.target.closest(".modal, .popover, .ctx-menu, #modelSelectBtn, #btnMore, .channel-bar")) return;
      closeAllPopovers();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeAllPopovers();
        document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
        document.body.classList.remove("modal-open");
      }
    });
  }

  function initSettingsPanels(root) {
    if (!root) return;
    const tabs = root.querySelectorAll("[data-settings-tab]");
    const panels = root.querySelectorAll("[data-settings-panel]");
    tabs.forEach((tab) => {
      tab.onclick = () => {
        tabs.forEach((t) => t.classList.toggle("active", t === tab));
        panels.forEach((p) => p.classList.toggle("hidden", p.dataset.settingsPanel !== tab.dataset.settingsTab));
      };
    });
    if (!root.dataset.settingsBound) {
      root.dataset.settingsBound = "1";
      root.addEventListener("click", (e) => {
        const t = e.target.closest("[id]");
        if (!t || !root.contains(t)) return;
        if (t.id === "btnDetectEngines") {
          state.settings.engines.codebuddy.path = root.querySelector("#setBuddyPath")?.value || "codebuddy";
          state.settings.engines.codebuddy.status = "ok";
          state.settings.engines.codebuddy.statusLabel = "已安装";
          saveSettings();
          updateEngineTags(root);
          renderDetail();
          toast("检测完成", "success");
        } else if (t.id === "btnResetPath") {
          state.settings = structuredClone(DEFAULT_SETTINGS);
          saveSettings();
          fillSettingsForm(root);
          updateEngineTags(root);
        } else if (t.id === "btnSaveSettings" || t.id === "btnSaveSettingsStandalone") {
          persistSettingsFromForm(root);
        }
      });
      root.addEventListener("change", (e) => {
        const input = e.target.closest(".engine-path");
        if (!input || !root.contains(input)) return;
        const key = input.dataset.engine;
        if (key && state.settings.engines[key]) {
          state.settings.engines[key].path = input.value;
          state.settings.engines[key].status = input.value ? "ok" : "warn";
          state.settings.engines[key].statusLabel = input.value ? "已配置" : "未配置";
          saveSettings();
          updateEngineTags(root);
        }
      });
    }
    fillSettingsForm(root);
    updateEngineTags(root);
  }

  function fillSettingsForm(root) {
    const s = state.settings;
    const set = (sel, val) => {
      const el = root.querySelector(sel);
      if (el) el.value = val;
    };
    set("#setCursorPath", s.engines.cursor.path);
    set("#setCodexPath", s.engines.codex.path);
    set("#setBuddyPath", s.engines.codebuddy.path);
    set("#setPort", s.port);
    set("#setTimeout", s.approvalTimeout);
    set("#setTheme", s.theme);
    const an = root.querySelector("#setAnalytics");
    if (an) an.checked = s.analytics;
  }

  function persistSettingsFromForm(root) {
    const s = state.settings;
    s.port = Number(root.querySelector("#setPort")?.value) || 8799;
    s.approvalTimeout = root.querySelector("#setTimeout")?.value || "5";
    s.theme = root.querySelector("#setTheme")?.value || "system";
    s.analytics = !!root.querySelector("#setAnalytics")?.checked;
    saveSettings();
    toast("设置已保存", "success");
    if (s.theme === "light") applyTheme(true);
    else if (s.theme === "dark") applyTheme(false);
    const brandPort = document.getElementById("brandHarnessPort");
    if (brandPort) brandPort.textContent = `Harness · 127.0.0.1:${s.port}`;
  }

  function updateEngineTags(root) {
    const s = state.settings;
    root.querySelectorAll("[data-engine-tag]").forEach((tag) => {
      const e = s.engines[tag.dataset.engineTag];
      if (!e) return;
      tag.className = `tag ${e.status === "ok" ? "ok" : "warn"}`;
      tag.textContent = e.statusLabel;
    });
  }

  function initSettingsPage() {
    initSettingsPanels(document.getElementById("settingsPage"));
    initTheme();
  }

  function initNewBotPage() {
    document.querySelector("#formNewBotPage")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const ws = loadWorkspace();
      state.channels = ws.channels;
      state.bots = ws.bots;
      state.teams = ws.teams || [];
      const channelId = new URLSearchParams(location.search).get("channel") || "work";
      if (!getChannel(channelId)) state.selectedChannelId = state.channels[0]?.id || "work";
      else state.selectedChannelId = channelId;
      const id = createBotFromForm(new FormData(e.target), state.selectedChannelId);
      saveWorkspace();
      location.href = `index.html?channel=${encodeURIComponent(state.selectedChannelId)}&bot=${encodeURIComponent(id)}`;
    });
    document.querySelector("#btnCancelNew")?.addEventListener("click", () => (location.href = "index.html"));
    document.querySelector(".backdrop")?.addEventListener("click", () => (location.href = "index.html"));
    initTheme();
  }

  function boot() {
    const page = document.body.dataset.page || "home";
    const ws = loadWorkspace();
    state.channels = ws.channels;
    state.bots = ws.bots;
    state.teams = ws.teams || [];
    state.settings = loadSettings();
    initTheme();

    if (page === "home") {
      const params = new URLSearchParams(location.search);
      const chParam = params.get("channel");
      const botParam = params.get("bot");
      const teamParam = params.get("team");
      if (chParam && getChannel(chParam)) state.selectedChannelId = chParam;
      if (teamParam && getTeam(teamParam)) {
        state.selectedTeamId = teamParam;
        state.selectedBotId = "";
      } else if (botParam && getBot(botParam)) {
        state.selectedBotId = botParam;
        state.selectedTeamId = null;
      }
      bindHome();
      renderChannelBar();
      const ch = getChannel(state.selectedChannelId);
      if (state.selectedTeamId && ch?.teamIds?.includes(state.selectedTeamId)) {
        selectTeam(state.selectedTeamId);
      } else if (state.selectedBotId && ch?.botIds.includes(state.selectedBotId)) {
        selectBot(state.selectedBotId);
      } else {
        selectChannel(state.selectedChannelId, true);
      }
    } else if (page === "settings") {
      initSettingsPage();
    } else if (page === "new-bot") {
      initNewBotPage();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
