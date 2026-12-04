# 架构设计：前端全面对齐 V7 高保真原型（ARCH-v7-restyle）

> 作者：架构师 高见远 ｜ 团队：software-v7-restyle ｜ 上游：`docs/prd/PRD-v7-restyle.md`
> 权威原型：`prototype/redesign.html`（行号均指该文件）；已执行主理人对 PRD §6 五项裁决，本文不再讨论。
> 约束重申：业务逻辑/API/协议/数据层零改动；桌面已有功能不删；不引入外部依赖。

---

## Part A · 系统设计

### 1. 实现方案

#### 1.1 核心难点

| 难点 | 对策 |
|---|---|
| styles.css 3415 行、~80 条 `[data-theme=light]` 硬编码覆盖（L2835–3415） | **Token 别名层 + 双套定义**：不重命名存量 token（避免 3415 行全量 churn），在 `:root` 落 V7 token 全集，旧名以 `var()` 别名指向新 token；`html[data-theme=light]` 只覆盖 token 值，不写组件级硬编码 |
| 审批 2 分钟倒计时（协议无 deadline 字段） | 前端本地计时：`useHarnessChat` 收到 `approval.required` 时补记 `receivedAt`，卡片每秒渲染剩余时间；120s 到期自动调用既有 `decideApproval("deny")`（内部走既有 `resolve_approval` RPC）；收到 `approval.resolved` 清计时器；裁决后按钮禁用防竞态 |
| 双主题初值跟随系统 + 手动锁定 | localStorage 值域扩为 `auto / light / dark`（旧值 `"light"` 迁移为 `light`，其余视为 `auto`）；`auto` 时监听 `prefers-color-scheme` change |
| 两端色值一致 | 单一色值来源：本文 §5 共享知识表即唯一权威，桌面 CSS 与 App `theme.ts` 均按表逐值落地，QA 逐值比对 |
| App 原生 tabbar 无法承载 V7 毛玻璃/胶囊 | 裁决 3：保留原生 tabbar，`setTabBarStyle` 换 V7 色、`setTabBarBadge` 做待审批提示；不做自定义 tabbar（PRD P2-6 冻结） |

#### 1.2 技术选型（不新增依赖）

- 桌面：沿用 React 18 + 纯 CSS 变量主题（无 Tailwind/styled-components 迁移，改造成本最低）。倒计时用 `useEffect + setInterval` 每秒 tick（与原型 `cdTimer` L1056–1068 同构）。
- App：沿用 uniapp + Vue3 `reactive` 主题单例（`theme.ts` 机制保留，只换值/扩字段）。粘贴分发用 `input` 的 `@paste` 事件（原型 L1916–1924 同构）。
- 明确不引入：任何 UI 库、动画库、日期库、CSS-in-JS。

#### 1.3 架构模式

不变。桌面维持「App.tsx 单容器 + hooks（useWorkspace/useHarnessChat）+ 纯展示组件」；App 维持「pages + lib/store + theme 单例」。本次改造全部落在**展示层**（CSS / 组件 JSX/Vue 模板 / 少量 UI-only state），唯一新增"逻辑"是审批超时定时器（前端 UI 行为，不触协议）。

---

### 2. 文件清单

图例：级别 = 重写（结构重排）/ 增量（在既有结构上改）/ 微调（色值/细节）。

#### 2.1 桌面端 `packages/ui`

| 文件 | 行号参考 | 改造内容 | 级别 |
|---|---|---|---|
| `src/styles.css` | 全文 3415 行；`:root` L1–30；浅色覆盖区 L2835–3415（~80 条） | ① `:root` 重铸为 V7 token 全集（深色默认）+ 旧名别名；② 新增 `:root[data-theme="light"]` 纯 token 覆盖块（浅色独立设计值，非反相）；③ L2835–3415 逐条清理：能 token 化的改双套 token，确难 token 化的 ≤5 处集中到文末「显式覆盖登记」注释块；④ 全局基线：body 顶部光晕、`button:active` 位移、focus-visible accent、细滚动条、`prefers-reduced-motion`、弹窗 pop/主题 0.2s 过渡（原型 L108–116/L543/L816–818）；⑤ 组件视觉逐区对齐（审批卡/ composer / 侧栏 / 右栏 / 消息流 / 菜单 / toast / 空态） | 重写（token 层）+ 增量（组件层） |
| `src/main.tsx` | L6–9 | 主题引导改为三态：读 `botmaestro.theme`（缺省/`auto` → `matchMedia("(prefers-color-scheme: light)")` 决定 data-theme） | 微调 |
| `src/App.tsx` | 主题 state L87–102；detailCollapsed L80；sessionMenu L73–77/L346–422；重命名 L386–396；toast L919–934；审批卡挂载 L912–917 | ① 主题三态（auto 监听 `matchMedia change`）+ 标题栏切换钮写锁定值；② detailCollapsed 初值改「localStorage 记忆 > 宽度 ≥1280 默认展开」并在手动切换时持久化（P0-6）；③ 菜单锚定改触发钮 rect + 视口 clamp（原型 L1385–1391）；④ 菜单重命名直达目标会话（renameTargetId 模式，P1-4）；⑤ toast 改造为带动作按钮组件挂载点；⑥ 新增审批超时 effect + 全局 Esc 分层 keydown | 增量 |
| `src/hooks/useHarnessChat.ts` | PendingApproval L28–33；`approval.required` L177–185；`decideApproval` L470–481 | PendingApproval 增加纯前端字段 `receivedAt: number`；`decideApproval` 增加防重入守卫（裁决中禁重复发） | 微调 |
| `src/components/ApprovalCard.tsx` | 全文 52 行 | V7 化重写：warn 描边 + 3px 左色条 + warn-soft 底、头部 warn 图标 + 标题 + mm:ss 倒计时胶囊（<30s 转 danger）、mono 摘要块、三按钮（允许一次 primary / 允许目录 / 拒绝 danger）、hint「超时将默认拒绝」、裁决后压缩单行 `.done` 态（样式在 styles.css，结构在此） | 重写 |
| `src/components/ComposerAttach.tsx` | slash 面板 L13/L127–157/L260–271 | slash 面板视觉对齐 `.slash-palette`：标题行快捷键提示、kind 徽章（skill 青 / mcp 橙）、desc 右截断、选中 `--sel-bg`；键盘导航逻辑不动（P1-8） | 微调 |
| `src/components/DetailPanel.tsx` | 分区 L129–424 | 分区骨架对齐 `.sp-sec`（折叠头 chev 旋转、快捷行、+/− 统计色）；**真实数据映射**（裁决 4）：现有分区（项目/会话/小队或 Bot/引擎状态）映射 V7 分区骨架，无对应 mock 分区（产物/变更）不渲染；无数据的分区隐藏 | 增量 |
| `src/components/ConfirmDialog.tsx` | 57 行 | 样式对齐 `.confirm`（narrow + danger-solid 确认钮），逻辑不动 | 微调 |
| `src/components/AgentAccountsSection.tsx` | L78 `window.confirm` | 换 ConfirmDialog（组件内本地 state 挂载） | 微调 |
| `src/components/MobileDevicesSection.tsx` | L42 `window.confirm` | 同上 | 微调 |
| `src/components/SettingsModal.tsx` | 832 行（8 分区） | 样式对齐 `.set-nav` 8 分区 + active 左竖条 + `.seg`/`.switch`/`.radio-card`/`.emptystate`（含空态回链按钮）；配对码倒计时等逻辑不动 | 微调（样式为主） |
| `src/components/SessionCreateModal.tsx` | 159 行 | 空态 `.emptystate` 回链「新建 Bot/小队」（小队空态无 Bot 时禁用 + 提示，原型 L1539–1544） | 增量 |
| `src/components/Toast.tsx` **（新增）** | — | 通用 toast：`showToast(msg, { label, onAction })`，底部居中浮层、2.6s 自动消失、动作按钮；替代 App.tsx L919–934 内联错误 toast 并扩展成功类提示（创建 Bot/小队/项目后回链） | 新增 |
| `src/components/BotModal.tsx` / `TeamModal.tsx` / `ProjectModal.tsx` | 285/144/125 行 | 创建成功回调接 toast 动作（「立即建会话/立即选用」）；样式随全局 token | 微调 |
| `src/components/Markdown.tsx` | 308 行 | 代码块浅色主题：优先 token 化；若难 token 化则登记至 styles.css 显式覆盖清单 | 微调 |

#### 2.2 App 端 `apps/mobile-uniapp`

| 文件 | 行号参考 | 改造内容 | 级别 |
|---|---|---|---|
| `src/theme.ts` | tokens L9–52；setTabBarStyle L81–89 | ① ThemeTokens 扩展：panel/input/accentDeep/accentText/okSoft/warnSoft/dangerSoft/textSub/shadow 等；② 深浅色值按 §5 换（dark primary `#7c8aff` / light `#4b5bd8`）；③ setTabBarStyle 换 V7 色；④ 新增 `syncApprovalBadge(hasPending)` 调 `uni.setTabBarBadge({ index:0, text:"!" })`/`removeTabBarBadge`（裁决 3） | 增量 |
| `src/components/ApprovalCard.vue` | 全文 133 行 | V7 化：顶部 2px warn 色条（::before 或独立 view）、warn 描边 + warn-soft 底、倒计时胶囊（<30s danger）、按钮「拒绝(danger 描边) 左 / 允许一次(primary 实心 ≥44pt) 右」、hint「『允许目录』请在电脑端本会话操作；超时默认拒绝」、done 降饱和 opacity .62 + 色条转 dim 单行化；**允许钮从 ok 绿改 primary 主色实心**（裁决 3） | 重写 |
| `src/components/Toast.vue` **（新增）** | — | 自制 toast（底部浮层 + 可选动作按钮 + 2.6s 自动消失）；配对成功/创建成功/裁决结果复用 | 新增 |
| `src/components/MessageBubble.vue` | 81 行 | 对齐 `.m-msg`：max-width 82%、收角圆角（助手 `18 18 18 6` / 用户 `18 18 6 18`）、助手侧 `--mb-border` 描边（深透明/浅实边）、m-who 名称行 + 成员回报标注 | 增量 |
| `src/pages/pair/pair.vue` | 全文 322 行 | V7 英雄区（深色光晕 + 点阵纹理 mask 渐隐 / 浅色天光渐变）、图标卡 + 22px 标题 + 48×4 accent 短横锚、**6 格分位码**（46×54 mono 24、聚焦 accent 描边 + accent-soft 光晕、整段粘贴自动分发 + 末格聚焦）、err-pill 错误条（danger-soft 底条 + rise）；**配对 claim RPC/密钥校验/扫码逻辑零改动**（现有 error/scanCode 流程 L35–157 保留，仅换皮） | 增量（视觉）+ 新增（分位码 UI） |
| `src/pages/sessions/sessions.vue` | 排序 L121–128；待审批点 L246/L275–280 | ① 排序改「有 pending 审批 > 置顶 > 创建时间」（原型 L1701）；② 待审批标记 danger 点改 warn 圆点 + warn-soft 光晕；③ engine-pill、分组头样式对齐 | 增量 |
| `src/pages/session/session.vue` | 341 行 | 气泡/审批卡布局适配、m-composer 胶囊输入 + 40×40 主色发送钮（busy 变 danger 方角停止钮）、安全区避让 | 增量 |
| `src/pages/me/me.vue` | 100 行 | m-card 行式布局、外观深浅 seg 控件（接 `setAppTheme`）、退出配对 danger block | 增量 |
| `src/pages/devices/devices.vue` | 147 行 | 设备卡 + 状态 chip + 说明卡、重新配对/解绑 danger block 对齐 | 增量 |
| `src/pages/settings/settings.vue` | 272 行 | m-card 化、云中转地址行、通知 switch 对齐 `.m-card` | 增量 |
| `src/pages/index/index.vue` | 35 行 | 启动/连接页色值随 token | 微调 |
| `src/pages.json` | tabBar L32–42、globalStyle L43–49 | tabBar 初始色值换 V7 深色套；backgroundColor 对齐 token | 微调 |
| `src/lib/store.ts` | approval chat-item L47/L159/L281 | 不改数据结构；仅如需为「倒计时」补 `receivedAt` 纯前端字段（同样不改协议/store 持久化） | 微调 |

---

### 3. 数据结构（主题与审批相关）

```mermaid
classDiagram
    %% 桌面端
    class ThemePrefs_Desktop {
        <<localStorage: botmaestro.theme>>
        +value: "auto"|"light"|"dark"
        +resolve(systemPrefersLight) "light"|"dark"
    }
    class ThemeTokens_Desktop {
        <<styles.css :root / [data-theme=light]>>
        +bg/app/panel/panel2/card/input
        +hover/active/border/border2
        +text/muted/dim
        +accent/accentDeep/accentSoft/accentText
        +ok/warn/danger ×(色值/soft/text)
        +selBg/selText/userBub/toolsBorder/mbBorder
        +overlay/grid/switchOff
        +shadow-lg/shadow-sm/shadow-accent
        +r-lg/r-md/r-sm/r-xs
    }
    class PendingApproval {
        +approvalId: string
        +turnId: string
        +kind: string
        +summary: string
        +receivedAt: number  %% 新增·纯前端
    }
    class ApprovalCard {
        +remainingMs: number  %% 每秒 tick
        -timerRef
        +render() 倒计时胶囊/.done 态
    }
    class TimeoutGuard {
        %% App.tsx 内 effect
        -APPROVAL_MS = 120000
        +tick() 剩余<0 → decideApproval("deny") + toast
        +clear() on approval.resolved
    }
    class Toast_Desktop {
        +message: string
        +label?: string
        +onAction?: () => void
        +autoDismiss 2.6s
    }
    useHarnessChat o-- PendingApproval
    App o-- ApprovalCard
    App o-- TimeoutGuard
    App o-- Toast_Desktop
    ApprovalCard ..> PendingApproval
    TimeoutGuard ..> useHarnessChat : decideApproval("deny")
```

```mermaid
classDiagram
    %% App 端
    class ThemeTokens_Mobile {
        <<theme.ts>>
        +bg/panel/card/input/border
        +text/textDim/textSub
        +primary/primaryDeep/primaryText/accentText
        +danger/ok/warn ×(色值/soft)
        +userBubble/botBubble
        +shadow
    }
    class ThemeState {
        <<reactive 单例>>
        +scheme: "light"|"dark"
        +pref: "system"|"light"|"dark"
    }
    class BadgeSync {
        +syncApprovalBadge(hasPending)
        %% uni.setTabBarBadge / removeTabBarBadge
    }
    class PairCodeInput {
        +cells: string[6]
        +onPaste(e) 整段分发+末格聚焦
        +onInput(i) 单格步进
    }
    class Toast_Mobile {
        +message + label? + onAction?
        +autoDismiss 2.6s
    }
    theme.ts --> ThemeTokens_Mobile : light/dark 双套
    theme.ts --> ThemeState
    theme.ts --> BadgeSync
    pair.vue o-- PairCodeInput
    sessions.vue ..> ThemeState : approvalPending 排序/warn 点
```

### 4. 程序调用流（审批超时 · 关键新交互）

```mermaid
sequenceDiagram
    participant WS as useHarnessChat
    participant App as App.tsx (TimeoutGuard)
    participant Card as ApprovalCard
    participant RPC as postApproval(resolve_approval)
    participant T as Toast

    WS->>App: event approval.required
    App->>App: setPendingApproval({..., receivedAt=now})
    App->>Card: 渲染 pending 卡（倒计时 mm:ss）
    loop 每秒
        Card->>Card: remaining = 120000 - (now - receivedAt)
        Card->>Card: <30s → 胶囊转 danger 样式
    end
    alt 用户先裁决
        User->>Card: 点击允许/拒绝（裁决后按钮禁用）
        Card->>RPC: decideApproval(decision)
        WS-->>App: approval.resolved
        App->>App: 清倒计时，卡片置 done 压缩态
    else 120s 超时
        App->>RPC: decideApproval("deny")
        App->>T: showToast("审批超时，已按默认拒绝")
        WS-->>App: approval.resolved → 清计时器
        App->>Card: done「已超时自动拒绝」态
    end
```

---

### 5. Anything UNCLEAR（含假设）

1. **浅色主题无既有「跟随系统」记忆语义**：假设旧 localStorage 值只有 `"light"`/无值；迁移规则：`"light"` → `light`，其余 → `auto`（首次启动跟随系统）。若线上已写死其他值域，需工程师在实现时 grep 确认。
2. **桌面「允许目录」确认**：桌面保留三按钮（协议决策枚举含 allow_dir）；App 仍只有 allow_once/deny，与 PRD §5-4 一致。
3. **detail 面板「产物/变更」分区**：按裁决 4 不做 mock、无数据分区隐藏——若 QA 发现 V7 分区骨架与现有真实数据无法一一对应，以「分区骨架样式对齐、数据用现有真实字段」为准。
4. **主题切换按钮交互**：标题栏按钮仍为 light/dark 二态切换（写入即锁定）；「跟随系统」不设独立按钮（初值行为已满足 P0-2 验收）。如 PM 需要「跟随系统」显式入口，追加到设置弹窗（成本极低）。
5. **setTabBarBadge 形态**：原生 API 只支持文字角标（红底白字，warn 色不可定制），按裁决 3 降级为文字角标「!」，QA 按此验收。

---

## Part B · 任务分解

### 6. 依赖包

**零新增**。既有依赖不变：桌面 react/react-dom/vite/typescript；App vue3/uniapp/sass（如页面已有）。禁止任何 `npm add`。

### 7. 任务列表（按实现顺序）

| ID | 任务名 | Source Files | 依赖 | 优先级 | 覆盖 PRD |
|---|---|---|---|---|---|
| **T01** | 桌面 Token 全集重铸 + 双主题三态 + 全局基线 | `packages/ui/src/styles.css`（:root 重铸 + 浅色 token 块 + 清理 L2835–3415 + 基线动效）、`src/main.tsx`（三态引导）、`src/App.tsx`（主题 state auto/light/dark + matchMedia 监听 + 切换钮） | — | P0 | P0-1、P0-2、P2-1/2/4/5（桌面基线部分）、P2-2 |
| **T02** | 桌面核心组件 V7 化 | `src/components/ApprovalCard.tsx`、`src/App.tsx`（composer/消息流/侧栏 JSX 结构性调整）、`src/components/DetailPanel.tsx`、`src/components/ComposerAttach.tsx`、`src/components/SessionCreateModal.tsx`（空态回链）、`src/components/SettingsModal.tsx`、`src/components/BotModal.tsx`/`TeamModal.tsx`/`ProjectModal.tsx`、`src/components/ConfirmDialog.tsx`、`src/styles.css` 对应组件区段 | T01 | P0/P1 | P0-4、P0-3、P1-5、P1-6、P1-7、P1-8、P1-2（桌面） |
| **T03** | 桌面交互补齐 + 残留清理 | `src/App.tsx`（审批超时 effect、Esc 分层、菜单锚定+clamp、renameTargetId、detailCollapsed ≥1280 默认展开+记忆）、`src/hooks/useHarnessChat.ts`（receivedAt + 防重入）、新增 `src/components/Toast.tsx` + App.tsx 挂载、`src/components/AgentAccountsSection.tsx` L78、`src/components/MobileDevicesSection.tsx` L42 | T02 | P0/P1 | P0-5、P0-6、P1-1（桌面）、P1-3、P1-4、P1-11 |
| **T04** | App Token 全集 + 审批卡 + 配对页 | `apps/mobile-uniapp/src/theme.ts`（tokens 扩展 + 换色 + setTabBarStyle + badge 同步）、`src/components/ApprovalCard.vue`（重写）、`src/pages/pair/pair.vue`（英雄区 + 6 格分位码 + 粘贴分发 + err-pill）、`src/pages.json`、`src/lib/store.ts`（receivedAt 纯前端字段）、审批倒计时/超时自动 deny 的 App 端实现（session.vue 内，与桌面同规则） | — | P0 | P0-7、P0-8、P0-9、P0-5（App 侧）、M-1/2/3/4/6 |
| **T05** | App 页面/组件全面对齐 + 收尾 | `src/components/Toast.vue`（新增）、`src/components/MessageBubble.vue`、`src/pages/sessions/sessions.vue`（待审批排序优先 + warn 点 + engine-pill）、`src/pages/session/session.vue`、`src/pages/me/me.vue`、`src/pages/devices/devices.vue`、`src/pages/settings/settings.vue`、`src/pages/index/index.vue`；触控热区核查（≥44pt） | T04 | P0/P1/P2 | P0-10、P1-1（App）、P1-2（App）、P1-9、P1-10、P1-12、P2-3（分位码微动效，tabbar 项冻结） |

> 说明：受「≤5 任务」硬性上限约束，T02 内组件较多但全部依赖同一 token 层且互不阻塞，可由工程师按 ApprovalCard → Composer/消息流 → DetailPanel → 弹窗顺序推进。P2-6（App 自定义 tabbar）按裁决 3 冻结，不入任务。

### 8. 共享知识（跨文件约定）

**Token 旧名映射表（桌面 styles.css 重铸的唯一依据）**：

| 旧 token（保留为别名） | V7 新 token | 深色值 | 浅色值 |
|---|---|---|---|
| `--bg-app` | `--app` | `#12141c` | `#f7f8fb` |
| `--bg-elevated` | `--panel` | `#181b25` | `#ffffff` |
| `--bg-input` | `--input` | `#141722` | `#f0f2f8` |
| `--bg-card` | `--card` | `#232838` | `#ffffff` |
| `--bg-hover` | `--hover` | `rgba(255,255,255,.06)` | `rgba(28,38,74,.05)` |
| `--bg-overlay` | `--overlay` | `rgba(4,5,8,.62)` | `rgba(28,38,74,.35)` |
| `--border` | `--border` | `rgba(255,255,255,.08)` | `rgba(28,38,74,.10)` |
| `--border-strong` | `--border2` | `rgba(255,255,255,.16)` | `rgba(28,38,74,.18)` |
| `--text` | `--text` | `#eef0f7` | `#1d2436` |
| `--text-secondary` | `--muted` | `#9aa2b8` | `#5b6478` |
| `--text-muted` | `--dim` | `#636b82` | `#6b7688` |
| `--accent` | `--accent` | `#7c8aff` | `#4b5bd8` |
| （新增） | `--accent-deep` | `#5a67e8` | `#3a48bd` |
| `--accent-soft` | `--accent-soft` | `rgba(124,138,255,.13)` | `rgba(75,91,216,.10)` |
| （新增） | `--accent-text` | `#a5b1ff` | `#3a48bd` |
| `--ok/--danger/--codex` | `--ok/--warn/--danger` 各配 `-soft/-text` | ok`#38b97e` warn`#f2b544` danger`#f06a6a` | ok`#14a06b` warn`#d98d0d` danger`#d94848` |
| `--radius/--radius-sm` | `--r-lg/md/sm/xs`（16/12/8/6） | 共用 | 共用 |
| （新增） | `--shadow-lg/sm/accent` | 见原型 L45 | 冷蓝投影（原型 L60–94） |
| （新增） | `--sel-bg/--sel-text` | `panel2` / `text` | `accent-soft` / `accent-text` |
| （新增） | `--user-bub` | `#3a44a0` | `var(--accent)` |
| （新增） | `--tools-border/--mb-border` | `transparent` | `var(--border)` |
| （新增） | `--grid` / `--switch-off` | `rgba(151,169,205,.055)` / `rgba(255,255,255,.14)` | `transparent` / 冷灰 |
| body 深色 radial `#1a1d29`（L74） | 顶部靛蓝光晕 | 原型 L108–116 | 浅色无光晕 |

**语义色使用规则（裁决 3）**：
- 「允许/前进」主操作 = `--accent` 实心（+ `--shadow-accent`）；「拒绝/删除」= danger（描边或 solid 确认钮）；warn 只承担注意信号（审批卡描边/色条/倒计时/hint），永不做主操作钮。
- 语义色一律三层取用：主色值（描边/图标）、`-soft`（底）、`-text`（浅色下前景加深）。
- 身份色（blue/purple/orange/pink/cyan `#6aa3f7/#b287f5/#ef9f4a/#ec7bb0/#4cc3e8`）仅用于 proj-dot、头像、MCP 徽章等身份标记，不参与状态语义。

**z-index 阶梯（桌面）**：普通 modal 20 → confirm 26 → session menu 30 → slash palette 32（锚定输入框上方）→ toast 40。App 端 toast 为页面内绝对定位顶层 view。

**动效时长**：主题切换 transition 0.2s；弹窗/菜单 pop 0.18s ease；toast 2.6s 自动消失；审批倒计时 1s tick；状态 chip pulse 2s 循环。全部动效在 `prefers-reduced-motion: reduce` 下趋零。

**存储键约定**：`botmaestro.theme`（值域 auto/light/dark，缺省=auto）；`botmaestro.detail`（"0"=收起，缺省=按宽度规则）；`botmaestro.ctxCollapsed`（沿用现状）。App 端沿用 `pref.theme`（system/light/dark，机制不动）。

**App 触控与安全区**：所有可点元素 ≥44pt（发送钮 40×40 需扩热区 padding、审批按钮 min-height 44、tab 项原生、外观 seg 行高 ≥44）；底部 composer/tabbar 避让 `env(safe-area-inset-bottom)`。

**协议/数据红线**：不改 `packages/protocol/src/events.ts`；不改任何 RPC/HTTP 端点；`receivedAt` 等计时字段只存在于前端组件/hook 内存，不落 store 持久化、不进事件 payload。

### 9. 任务依赖图

```mermaid
graph TD
    T01[T01 桌面 Token+双主题+基线] --> T02[T02 桌面组件 V7 化]
    T02 --> T03[T03 桌面交互+清理]
    T04[T04 App Token+审批卡+配对页] --> T05[T05 App 页面组件对齐+收尾]
```

（两条线 T01–T03 与 T04–T05 相互独立，可并行推进；T03/T05 为收尾合并点。）

---

## 风险与验证建议（给 QA）

| # | 风险 | 重点检查项 |
|---|---|---|
| R1 | Token 重铸引发浅色主题破相（3415 行 css 体量大） | 深浅两主题 × 全页面（会话/弹窗×8/设置 8 分区/右栏/菜单/toast）截图比对；确认浅色区 `[data-theme=light] .xxx{硬编码}` 仅剩登记清单内 ≤5 处 |
| R2 | 审批超时竞态（超时 deny 与用户裁决同时发） | 并发场景：倒计时最后一秒点击「允许」→ 应只有一次 RPC 生效、无报错；裁决后按钮禁用；多会话 pending 各自独立计时 |
| R3 | 主题三态迁移（旧 localStorage 值） | 旧版本遗留 `botmaestro.theme="light"` 升级后仍浅色；无记录 + 系统浅色 → 首启浅色；手动切换重启保持；系统切换时 auto 态实时跟随 |
| R4 | 右栏默认展开规则 | 1280×800 → 首启展开；1280 以下 → 收起；手动收起后重启宽屏仍收起；拖宽功能不回退 |
| R5 | App 色值一致性 | 深色 primary 逐值 `#7c8aff`（非 #5B8CFF）；浅色 `#4b5bd8`；tabbar/导航栏/背景随主题无破相；深浅切换全页面过一遍 |
| R6 | 配对页粘贴分发 + 兼容 | 粘贴 6 位串自动填满并聚焦末格；分段手输/退格步进正常；微信小程序端 `@paste` 行为验证（H5/小程序双端） |
| R7 | 触控热区 | 发送钮、审批双按钮、外观 seg 实测 ≥44pt；iPhone 底部安全区不遮挡 composer |
| R8 | 功能零回退 | 清空会话、拖拽调宽、上下文条记忆、设置 8 分区、引擎探测、配对码生成、扫码配对、会话 CRUD/置顶/归档全部回归；`window.confirm` 全库 grep 为 0 |
| R9 | Esc 分层顺序 | slash 开→Esc 只关 slash；confirm 开→先关 confirm；菜单→modal 逐层；输入焦点保持在输入框 |
