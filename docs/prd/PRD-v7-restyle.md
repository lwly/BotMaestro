# 增量 PRD：前端全面对齐 V7 高保真原型（PRD-v7-restyle）

> 作者：产品经理 许清楚 ｜ 团队：software-v7-restyle ｜ 状态：待架构师分解
> 唯一权威设计依据：`prototype/redesign.html`（V7，125KB 单文件）
> 参考存档：`prototype/mobile-visual-spec.md`（其 accent 色值已被主理人裁决覆盖，见 §0.2）

---

## 0. 约束与裁决（必须遵守，优先级高于一切细节）

1. **两端主色统一靛蓝**：深色主题 accent `#7c8aff`（deep `#5a67e8`），浅色主题 accent `#4b5bd8`（deep `#3a48bd`）。绿色仅作语义色（ok），不做品牌色。mobile-visual-spec.md 中的 `#5B8CFF / #2F5BE8` 一律**废弃**，以本裁决为准。
2. **双主题**：深色「午夜驾驶舱」/ 浅色「晨间工作室」。主题跟随 `prefers-color-scheme`；移动端已有 system/light/dark 偏好机制（`apps/mobile-uniapp/src/theme.ts`），**保留**。
3. **审批按钮语义**：「允许」类按钮用**主色实心**（前进动作）；琥珀（warn）仅承担注意信号（卡片底/色条/倒计时），不做主操作色。
4. **只改前端视觉/布局/交互层**：状态流转、API、数据层、协议一律不动；桌面端已有功能不删。

---

## 1. 项目信息

- Language：中文
- 技术栈（不变）：桌面端 Electron + React（`packages/ui`）；App 端 uniapp + Vue3（`apps/mobile-uniapp`）
- Project Name：`botmaestro_v7_restyle`
- 原始需求复述：BotMaestro 两端前端视觉全面对齐 V7 高保真原型（redesign.html），含双主题 Token、核心布局、审批卡、关键交互；业务逻辑零改动。

---

## 2. V7 原型能力盘点

### 2.1 Design Token 全表（redesign.html `:root` L13–59 / `html[data-theme="light"]` L60–94）

**几何/字体（两主题共用）**：`--r-lg:16 / --r-md:12 / --r-sm:8 / --r-xs:6`；`--font`（系统栈 + PingFang）；`--mono`（SF Mono/JetBrains）。

**深色「午夜驾驶舱」**：

| 分组 | Token → 值 |
|---|---|
| 背景层级 | `--bg:#0a0b10`、`--app:#12141c`、`--panel:#181b25`、`--panel2:#1e2230`、`--card:#232838`、`--input:#141722` |
| 交互态 | `--hover:rgba(255,255,255,.06)`、`--active:rgba(255,255,255,.09)` |
| 边框 | `--border:rgba(255,255,255,.08)`、`--border2:rgba(255,255,255,.16)` |
| 文字 | `--text:#eef0f7`、`--muted:#9aa2b8`、`--dim:#636b82` |
| 主色 | `--accent:#7c8aff`、`--accent-deep:#5a67e8`、`--accent-soft:rgba(124,138,255,.13)`、`--accent-text:#a5b1ff` |
| 语义色（三层：色值 + soft 底 + text 前景） | ok `#38b97e/.13/#4ed394`；warn `#f2b544/.12/#f2b544`；danger `#f06a6a/.12/#f58c8c` |
| 身份色 | blue `#6aa3f7` / purple `#b287f5` / orange `#ef9f4a` / pink `#ec7bb0` / cyan `#4cc3e8` |
| 组件专属 | `--sel-bg:var(--panel2)`、`--sel-text:var(--text)`、`--user-bub:#3a44a0`、`--tools-border/--mb-border:transparent`、`--overlay:rgba(4,5,8,.62)`、`--switch-off:rgba(255,255,255,.14)`、`--grid:rgba(151,169,205,.055)` |
| 阴影 | `--shadow-lg:0 30px 90px rgba(0,0,0,.55)`、`--shadow-sm:0 6px 20px rgba(0,0,0,.32)`、`--shadow-accent:0 4px 14px rgba(124,138,255,.35)` |

**浅色「晨间工作室」（独立设计，非反相）**：`--bg:#e6e8f0`、`--app:#f7f8fb`、`--panel/--card:#ffffff`、`--panel2/--input:#f0f2f8`；hover/active/border 换冷蓝基调 `rgba(28,38,74,…)`；文字 `#1d2436 / #5b6478 / #6b7688`；accent `#4b5bd8`（deep `#3a48bd`，accent-text 同 deep）；语义色加深（ok `#14a06b`、warn `#d98d0d`/text `#b45309`、danger `#d94848`）；`--sel-bg:var(--accent-soft)`、`--sel-text:var(--accent-text)`、`--user-bub:var(--accent)`、`--tools-border/--mb-border:var(--border)`、`--grid:transparent`、阴影换冷蓝投影；`color-scheme: light`。

**全局基线**：body 顶部靛蓝 radial 光晕（L108–116）；`button:active` 位移 1px；`:focus-visible` 2px accent outline；细滚动条 8px；`prefers-reduced-motion` 全局降动效（L816–818）。

### 2.2 桌面布局结构（L144–508）

- **窗口/标题栏**：`.window` 圆角 18、`--shadow-lg`；`.titlebar` 高 46，红绿灯 + 居中标题 + 右侧主题切换 icon-btn（`data-act="theme"`）。
- **侧栏** `.sidebar`：宽 268（≤1080px 收窄 236），`--panel` 底；结构 = 头部（logo-mark 靛蓝渐变 30×30 r9 + 状态点 + 收起钮）→ 搜索框 → 项目树（`.proj-row` L219：chev 折叠 + proj-dot 彩点 + 计数 + **行内「+」预选项目新建会话** L1149 `data-proj`）→ 会话行 `.sess-btn` L232（active 左侧 2px accent 竖条 `::before`、pin 图标、Bot/小队 tag、hover 浮现 more 菜单钮）→ 已归档折叠区 `.arch-toggle` → 底部用户卡。收起态 `.sidebar.rail` 66px 图标轨。
- **主区** `.main`：`.main-top` 头（min-height 64：36×36 头像 + 标题 + engine-pill + 副标题 + 上下文/详情开关 + 状态 chip `pulse` 呼吸动画 L294）；`.ctx-strip` 上下文条（默认收起，`.ctx-chip` 列项目/对象/会话 ID/目录/共享指令）；`.transcript` 内 `.thread` max-width 800 居中。
- **消息流**：`.day-sep` 日期分隔线；用户气泡 `.msg-user .bub`（主色 `--user-bub`、右对齐、max-width 76%、圆角 `14 14 4 14`）；AI 消息 `.msg-ai`（30×30 彩色头像 + 头部名/时间 + `.tools` 工具步骤条 L330 + `.ai-text` + `.ai-meta` 复制钮）；小队成员 `.msg-member` 左侧 2px accent 竖线 L329；busy 态 `.thinking` 三点跳动 L364。
- **审批卡** `.approval` L337–363：琥珀语言（1px warn 32% 描边 + **3px 左色条** + warn-soft 底、max-width 560）；头部 warn 图标 + 「需要审批 · …」+ 右侧倒计时胶囊 `.ap-cd`（mono，<30s 转 danger `.low`）；`<code>` 命令摘要块（input 底 mono）；按钮行「允许一次(primary) / 允许目录(普通) / 拒绝(danger)」；hint「超时将默认拒绝」；已裁决 `.approval.done` 压缩为单行（dim 色条 + check/x 图标 + 摘要）。
- **空态** `.empty` L369：64×64 大头像 + 标题 + 说明 + `.suggest` 建议胶囊（点击填入草稿 `data-act="fill"`）。
- **输入区** `.composer` L382：max-width 860 居中、`--card` 底、圆角 16；**focus-within** 边框转 accent + accent 阴影 + 底部内嵌线；chips 区（技能/MCP/图片 chip，`--accent-soft` 底，MCP 橙、图片蓝，可移除，尾注「仅本轮生效」）；textarea 自适应 48→220px；底部工具条（图片 / 分隔线 / 新会话 / spacer / 停止胶囊 stop-btn / 34×34 圆形主色发送钮带 `--shadow-accent`）。
- **`/` 面板** `.slash-palette` L434：浮于输入框上方，panel 底 r12 shadow-lg；标题行提示「↑↓ 选择 · Enter 确认 · Esc 关闭」；条目 = kind 徽章（skill 青 / mcp 橙）+ 名称 + 右侧 desc 截断；选中 `.sel` 用 `--sel-bg`；dsh 会话隐藏 MCP 项（`allowMcp()` L1028）。
- **右栏** `.detail` L452：宽 284（≤1080 收窄 248），panel 底；头部「详情 + 关闭」；快捷行（打开浏览器/查看文件夹/查看变更/打开终端）；折叠分区 `.sp-sec`（产物/小队或 Bot/项目/会话/引擎状态）`.sp-sec-h` chev 旋转；文件图标 `.file-ic`（浅色主题 color-mix 降饱和 L495）；变更条目 +/− 统计色；会话级设置内嵌（工作目录覆盖/附加指令）。
- **弹窗** `.modal` L535：r16 + `pop` 缩放淡入动画（L543）；overlay blur(6px)；`.seg` 分段控件；`.field` 表单；`.radio-card` 单选卡；`.emptystate` 虚线空态（**含「新建 Bot/小队」回链按钮** L1539–1544，小队空态在无 Bot 时禁用并提示）；`.switch` 开关（L589，accent 选中）；设置弹窗左侧 `.set-nav` 8 分区 + active 左竖条。
- **菜单** `.menu` L613：绝对定位、按触发钮 rect 锚定（`sess-menu` L2023–2029）+ 视口边缘 clamp（L1385–1391）；置顶/重命名/归档/sep/删除(danger)。
- **Toast** `.toast` L784：底部居中浮层，**可带下一步动作按钮**（`showToast(msg, {label})` L1044；`toast-act` L2186：如 Bot 创建后「立即建会话/立即选用」跳回会话弹窗）。2.6s 自动消失。
- **确认弹窗** `confirmModal()` L1050 + `confirmRouter()` L1416：narrow modal + `danger-solid` 确认钮，z-index 高于普通弹窗（26 > 20）。
- **按钮体系** `.btn` L509：primary（accent 实心 + shadow-accent）/ danger（描边）/ danger-solid / ghost / sm / block。

### 2.3 桌面关键交互（JS）

| 交互 | 实现位置（redesign.html） | 规范 |
|---|---|---|
| 审批 2 分钟倒计时过期自动拒绝 | `APPROVAL_MS=120000` L850；`cdTimer` 每秒扫描 L1056–1068 | pending 审批缺 deadline 则补 `now+120s`；到期置 `deny` + toast「审批超时，已按默认拒绝」；倒计时 <30s 视觉转 danger |
| 主题 | `load()` L951–953；`data-act="theme"` L1999 | 初值跟随 `prefers-color-scheme`；标题栏手动切换 |
| 右栏默认展开 | `load()` L953；`PREF_KEY` L830/L2032–2036/L2235–2239 | 首次：`min-width:1280px` 匹配则展开；用户手动切换后写 localStorage 永久记住 |
| Esc 分层关闭 | keydown L1887–1894 | 顺序：`/` 面板 → 确认弹窗 → 菜单 → 普通弹窗 → 移动端返回 |
| `/` 面板键盘导航 | L1896–1907 | ↑↓ 循环选、Enter 采纳、Esc 关闭，焦点保持在输入框（`keepTaFocus` L1926） |
| Enter 发送 / Shift+Enter 换行 | L1908–1912 | |
| 重命名按目标会话 | `renameTargetId` L2060 + `renameModal` L1578 | 菜单/详情面板重命名均指向**目标会话**而非当前会话 |
| 会话排序 | `sortPin` L1131 | 置顶优先 |
| 项目行「+」 | L1149 | `data-proj` 预选项目打开新建会话弹窗（`open` L2037） |
| Toast 下一步动作 | `toast-act` L2186 | 创建 Bot/小队/项目后 toast 提供「立即选用/立即建会话/新建会话」 |
| 清空/删除均走自制确认弹窗 | `clear`/`del-sess`/`del-proj`/`unbind` | 不可恢复操作必须 confirm，danger-solid |

### 2.4 移动端规范（`.phone` 区 L629–793 + 手机视图函数 L1651–1821）

- **结构**：statusbar → `m-top` 导航（back + 头像 + 标题 + 状态）→ 内容区 → `m-composer`（胶囊输入框 + 40×40 主色发送钮，busy 变 danger 方角停止钮 L740）→ `tabbar`。
- **Tab 栏** `.tabbar` L673：3 Tab（会话/设备/我的），`color-mix panel 84%` + `backdrop-filter: blur(20px) saturate(1.4)` 毛玻璃；选中 = accent-text 图标文字 + 底部 32×16 `accent-soft` 胶囊底座；**会话 Tab 有待审批时显示 warn `badge-dot`** L691。
- **会话列表** `mobileSessions()` L1698：项目分组头 `.group-h`（大写 + 计数）；行 = 42×42 头像 + 名称 + 最后一条消息预览（截 26 字）+ **待审批 warn 圆点 `.m-approve-dot`（带 warn-soft 光晕）** + engine-pill；**排序：有 pending 审批的会话优先 > 置顶优先** L1701。
- **聊天气泡** `.m-msg` L698：max-width 82%；助手侧 `--card` 底 + `--mb-border` 描边（浅色不透明）、圆角 `18 18 18 6`；用户侧 `--user-bub` 实心、`18 18 6 18`、右对齐；AI 行带 30×30 头像 + `.m-who` 名称行（成员回报标注）。
- **审批卡** `.m-approval` L710：warn 32% 描边 + warn-soft 底 + **顶部 2px warn 色条（`::before`）**；头部「待你裁决」+ 右侧倒计时胶囊（<30s 转 danger）；`<code>` 摘要；**双按钮通栏 min-height 44：拒绝(danger 描边)在左、允许一次(primary 实心)在右** L1789–1792；hint「『允许目录』请在电脑端本会话操作；超时默认拒绝」（移动端无允许目录）；已裁决 `.done` 降饱和 opacity .62 + 色条转 dim + 单行化。
- **空态回链**：mobile 复用桌面 `sessionModal`，Bot/小队空态含「新建 Bot / 新建小队」按钮（L1539–1544）。
- **配对页** `pairScreen()` L1665：`.pair-hero` 英雄区（深色：顶部靛蓝 radial 光 + `--grid` 点阵纹理 mask 渐隐 L750–757；浅色：靛蓝 10% 天光渐变、无纹理）；84×84 描边图标卡 + 22px 标题 + 48×4 accent 短横锚；**6 格分位码 `.code-input`**（46×54、mono 24、聚焦 accent 描边 + `accent-soft` 光晕 L768–774）；**整段粘贴自动分发 6 格**（paste 事件 L1916–1924，数字过滤 + 末格聚焦）；密钥输入；`.btn primary block` 44 高；错误 `.err-pill`（danger-soft 底条 + rise 动画 L775–781）。
- **Toast**：同一 `.toast` 组件，支持动作按钮（如「配对成功 · 已连接『我的电脑』」）。
- **设置/我的**：`.m-card` 卡片式行（app 内通知/审批推送 switch、云端中转地址、外观深浅 seg、退出配对 danger block）；`.m-top back` 二级页。
- **设备页**：设备卡 + 状态 chip + 云端中转/端到端加密说明卡 + 重新配对/解绑按钮。

---

## 3. 两端差距清单

图例：✅ 已有（仅需色值/细节对齐）｜🟡 部分（结构有但能力/视觉缺口明确）｜❌ 无

### 3.1 桌面端 `packages/ui` vs V7

| # | 能力 | 现状 | 差距要点 |
|---|---|---|---|
| D-1 | 双主题机制 | 🟡 | 已有浅色主题（styles.css L2835–3415），但为「变量覆盖 + ~80 条 `[data-theme=light]` 散落选择器」模式；V7 要求 token 全集双套定义 + 组件专属 token（sel/user-bub/tools-border/mb-border/grid/overlay 等），散落覆盖需清理归位 |
| D-2 | 主色 | 🟡 | 现为 `#6366f1`（深）/`#4f46e5`（浅）；须换 `#7c8aff`/`#4b5bd8` 全套（含 deep/soft/text/focus-ring/阴影） |
| D-3 | 主题初值 | ❌ | 现默认深色 + localStorage（main.tsx L7、App.tsx L87–101）；V7 须跟随 `prefers-color-scheme` 作初值 |
| D-4 | Token 命名/全集 | 🟡 | 现有 `--bg-app/--bg-elevated/--bg-input/--bg-card` 等；缺 `--accent-deep/--accent-text`、语义色 soft/text 双层、`--shadow-accent/--shadow-lg/--shadow-sm`、`--user-bub`、`--grid`、`--switch-off`、5 个身份色等 |
| D-5 | 审批卡视觉 | 🟡 | `ApprovalCard.tsx` 有（允许一次/允许目录/拒绝 + 自动聚焦首钮）；缺：琥珀描边+3px 左色条+warn-soft 底、倒计时胶囊 `.ap-cd`（<30s 转 danger）、hint 文案、`.done` 压缩态 |
| D-6 | 审批 2 分钟超时自动拒绝 | ❌ | 无任何 deadline/timeout 逻辑（仅 SettingsModal 有配对码倒计时）；需每秒扫描 pending → 到期自动 deny + toast |
| D-7 | Toast | 🟡 | 有 toast（仅错误提示 `chat.error/ws.error`，L920）；缺：成功类提示复用、**下一步动作按钮**、V7 样式（底部居中浮层 + btn sm） |
| D-8 | 自制确认弹窗 | ✅ | `ConfirmDialog.tsx` 已替代 window.confirm（仅 `AgentAccountsSection.tsx` L78、`MobileDevicesSection.tsx` L42 残留 2 处原生 confirm 待统一） |
| D-9 | `/` 面板 | 🟡 | `ComposerAttach.tsx` 已有完整键盘导航（↑↓/Enter/Esc/Tab + 焦点保持）；视觉需对齐 `.slash-palette`（kind 徽章配色、desc 右侧截断、标题快捷键提示行） |
| D-10 | Esc 分层关闭 | 🟡 | 各弹窗独立 `useDialogEscape`，无全局分层顺序（slash → confirm → menu → modal）；需统一分层 |
| D-11 | 会话菜单 | 🟡 | `sessionMenu` 已有（置顶/重命名/归档/删除）；需对齐 `.menu` 样式与**按触发钮 rect 锚定 + 视口 clamp**（V7 L1385–1391） |
| D-12 | 重命名按目标会话 | 🟡 | 菜单重命名目前提示「切换到该会话后重命名」（App.tsx L389）；V7 支持 `renameTargetId` 直接对目标会话改名 |
| D-13 | 项目树 | 🟡 | 项目折叠/会话行/pin-mark/置顶排序已有；缺：proj-dot 彩色项目点、行内「+」预选项目新建（现仅顶部「＋ 新会话」）、已归档折叠区样式对齐、sess-btn active 左侧 2px 竖条 |
| D-14 | 右栏 | 🟡 | `DetailPanel` 已有且可拖宽；默认收起 `useState(true)` 无持久化；V7 要求 **≥1280px 默认展开 + localStorage 记住偏好**；分区样式（sp-sec 折叠头、file-ic 浅色降饱和、+/− 统计色）需对齐 |
| D-15 | 布局几何 | 🟡 | 侧栏 264≈268 已近似；V7 细节：标题栏 46 + 主题切换钮位置、main-top min-height 64、thread max-width 800、composer max-width 860、右栏 284 |
| D-16 | Composer | 🟡 | 有 composer-card 与 slash；缺：focus-within accent 三重态、chips 区（技能/MCP/图片 chip 可移除 + 「仅本轮生效」尾注）、图片 chip、圆形主色发送钮 + shadow-accent、停止胶囊 |
| D-17 | 消息流 | 🟡 | 有消息/工具步骤/复制；需对齐：day-sep、用户气泡主色右对齐 76%、AI 头像+名+时间头、msg-member 竖线、thinking 三点、ai-meta、empty-suggest 对齐 `.suggest` |
| D-18 | 空态回链 | 🟡 | 会话弹窗空态现有提示文案；V7 要求 `.emptystate` 含「新建 Bot/小队」按钮回链（小队空态无 Bot 时禁用+提示） |
| D-19 | 小组件 | 🟡 | engine-pill/tag/status-chip(pulse)/seg/switch/ctx-strip 等需逐一对齐 V7 色值与形态 |
| D-20 | 基线细节 | ❌ | body 顶部光晕、button:active 位移、focus-visible accent、细滚动条色、`prefers-reduced-motion`、弹窗 pop 动画、主题切换 transition |

### 3.2 App 端 `apps/mobile-uniapp` vs V7

| # | 能力 | 现状 | 差距要点 |
|---|---|---|---|
| M-1 | 主题机制 | ✅ | `theme.ts` 双主题 + system/light/dark 偏好 + 系统监听，**保留不动**；仅换 token 值 |
| M-2 | Token 全集 | 🟡 | `ThemeTokens` 仅 13 个字段（bg/card/border/text/textDim/primary/primaryText/danger/ok/warn/userBubble/botBubble）；缺 panel/input 层级、soft/text 双层语义色、accent-text、shadow、身份色等；色值需按裁决换 `#7c8aff/#4b5bd8`（**非** mobile-visual-spec 的 #5B8CFF/#2F5BE8） |
| M-3 | 审批卡 | 🟡 | `ApprovalCard.vue` 双按钮已有；缺：顶部 2px warn 色条、warn 描边+soft 底、倒计时胶囊（<30s danger）、按钮顺序（拒绝左/允许右）与允许钮主色实心确认、done 压缩降饱和态、hint「允许目录请在电脑端操作」 |
| M-4 | 审批超时自动拒绝 | ❌ | 无；同 D-6（移动端仅展示倒计时与提示，裁决仍可前发；超时自动 deny 行为需与桌面一致，见 §6-1） |
| M-5 | Toast | ❌ | 无自制 toast 组件（grep 无 toast）；需新建（含动作按钮能力），配对成功/裁决结果/创建成功复用 |
| M-6 | 配对页 | 🟡 | `pair.vue` 单输入框输码 + 扫码带密钥已有；缺：V7 英雄区（光晕/点阵/短横锚）、6 格分位码 + 焦点光晕、**整段粘贴分发**（现靠扫码或手输）、err-pill 样式 |
| M-7 | 会话列表 | 🟡 | 项目分组 + 置顶排序已有（sessions.vue L121–123）；缺：待审批会话**排序优先于置顶**（V7 L1701）、warn 圆点（现为 danger 点 L246）、engine-pill、V7 卡片形态 |
| M-8 | 聊天气泡 | 🟡 | MessageBubble 已有用户/助手区分；需对齐 max-width 82%、圆角朝向收角 6px、助手侧描边 token（--mb-border 深透明/浅实边）、m-who 名称行、成员回报标注 |
| M-9 | Tab 栏 | 🟡 | 用原生 `uni.setTabBarStyle`（theme.ts L81–89）；V7 blur 毛玻璃 + 胶囊底座 + warn badge-dot 原生 tabbar 无法实现，见 §6-3 |
| M-10 | 我的/设置/设备页 | 🟡 | 页面齐全；需对齐 m-card 行式布局、外观 seg 控件、danger block 按钮、状态 chip |
| M-11 | 空态回链 | ❌ | 新建会话选择器 Bot/小队空态需回链「新建 Bot/小队」 |
| M-12 | 触控热区 | 🟡 | 需按 V7 核查 ≥44pt（发送钮、审批按钮、Tab 项）与安全区避让 |

---

## 4. 需求池（增量，全部为视觉/交互层）

### P0 — Must have（主题 Token + 核心布局 + 审批卡）

| ID | 需求 | 验收标准 |
|---|---|---|
| P0-1 | **桌面 Token 全集重铸**：按 §2.1 全表落地双套定义；清理 `[data-theme=light]` 散落硬编码（styles.css L2835–3415 区段改造），新增缺失 token（accent-deep/text、语义 soft/text、shadow×3、user-bub、sel、grid、switch-off、身份色）；主色换 `#7c8aff`（深）/`#4b5bd8`（浅） | ① styles.css 中无 `[data-theme=light] .xxx{硬编码颜色}`（仅 token 覆盖，参照 mobile-visual-spec §6 红线）；② 切换主题一键不破相（全页面抽查）；③ 主色/语义色与 V7 逐值一致 |
| P0-2 | **桌面主题跟随系统**：初值 `prefers-color-scheme`，保留标题栏手动切换与 localStorage 记忆 | 系统浅色 + 无本地记录时首启为浅色；手动切换后重启保持所选 |
| P0-3 | **桌面核心布局对齐**：标题栏 46（含主题切换钮）、侧栏 268/rail 66、main-top 64、thread 800、composer 860、右栏 284、圆角/阴影/字体栈对齐 | 与 redesign.html 并排目测：三栏宽度、层级底色、标题栏结构一致；1080/780 断点行为一致 |
| P0-4 | **桌面审批卡 V7 化**：琥珀描边+3px 左条+warn-soft 底、warn 图标+标题、mono 摘要块、三按钮（允许一次 primary / 允许目录 / 拒绝 danger）、hint、`.done` 压缩态 | pending 卡与 V7 `.approval` 逐项一致；裁决后压缩为单行摘要；按钮语义符合裁决 3（允许=主色实心） |
| P0-5 | **桌面审批 2 分钟倒计时 + 超时自动拒绝**：pending 审批显示 mm:ss 倒计时（<30s 转 danger 色），到期自动执行 deny 并 toast「审批超时，已按默认拒绝」 | ① 倒计时随秒刷新；② 2 分钟后卡片自动变 done「已拒绝」；③ 超时拒绝走现有 `resolve_approval` RPC（不改协议）；④ 多会话 pending 均被扫描 |
| P0-6 | **桌面右栏默认策略**：窗口宽 ≥1280 默认展开，否则收起；用户手动切换后 localStorage 持久化并优先于宽度规则 | ① 首启 1280+ 展开 / <1280 收起；② 手动收起后重启（宽屏）仍收起；③ 现有拖宽功能不删 |
| P0-7 | **App Token 全集 + 色值对齐**：扩展 `ThemeTokens` 至覆盖 V7 需要的层级（panel/input/soft/text 层级/accent-text/shadow），深浅两套色值按裁决 1 对齐；原生 tabBar/导航栏同步色随换 | ① 切深浅主题全部页面无破相；② 深色 primary=#7c8aff、浅色 #4b5bd8；③ system 偏好机制行为不变 |
| P0-8 | **App 审批卡 V7 化**：顶部 2px warn 色条、warn 描边+soft 底、倒计时胶囊、按钮「拒绝（danger 描边）左 / 允许一次（primary 实心，≥44pt）右」、done 降饱和压缩态、hint 文案 | 与 V7 `.m-approval` 一致；允许按钮为主色实心（非琥珀）；无「允许目录」按钮（保留现状决策枚举 allow_once/deny） |
| P0-9 | **App 配对页 V7 化**：英雄区（深色光晕+点阵纹理 / 浅色天光渐变）、图标卡+短横锚、6 格分位码（聚焦 accent 描边+光晕）、**整段粘贴自动分发**、err-pill 错误条；保留扫码与密钥输入、现有 claim 流程 | ① 粘贴 6 位串自动填满并聚焦末格；② 现有配对 RPC/密钥校验逻辑零改动；③ 错误提示为 err-pill 条非满屏红 |
| P0-10 | **App 会话列表对齐**：待审批会话排序最前（> 置顶）、warn 待审批圆点（warn-soft 光晕）、engine-pill、分组头样式 | 有 pending 审批的会话排在列表首位并带 warn 点；裁决后位置回落 |

### P1 — Should have（次级组件 + 键盘导航 + 关键交互补齐）

| ID | 需求 | 验收标准 |
|---|---|---|
| P1-1 | **Toast 带下一步动作**（两端）：自制 toast 浮层 + 可选动作按钮，2.6s 自动消失；桌面创建 Bot/小队/项目后提供「立即选用/立即建会话/新建会话」回链 | toast 动作点击后跳转正确（如回会话弹窗并定位）；无动作时纯文本 |
| P1-2 | **会话弹窗空态回链**（两端）：Bot/小队空态显示引导文案 +「新建 Bot / 新建小队」按钮；小队空态在无 Bot 时禁用并提示 | 空项目下从会话弹窗可一键创建 Bot 后回到选择列表 |
| P1-3 | **桌面菜单锚定 + Esc 分层**：会话菜单按触发钮 rect 锚定并做视口 clamp；Esc 关闭顺序统一为 slash → confirm → 菜单 → 弹窗 | 菜单不溢出窗口；在 slash 面板开着时按 Esc 只关面板；连续 Esc 逐层关闭 |
| P1-4 | **桌面重命名直达目标会话**：菜单/详情的重命名弹窗直接编辑目标会话（renameTargetId 模式），不再要求先切换 | 对非当前会话重命名成功且列表即时更新 |
| P1-5 | **桌面项目树细节**：proj-dot 项目彩点、会话行 hover 浮现 more 钮、active 左 2px accent 竖条、已归档折叠区、项目行「+」预选项目新建 | 项目行 + 打开的新建会话弹窗已预选该项目 |
| P1-6 | **桌面 Composer V7 化**：focus-within accent 三重态、chips 区（含图片 chip 与移除钮、「仅本轮生效」尾注）、圆形主色发送钮 + shadow-accent、停止胶囊样式 | 聚焦态与 V7 一致；chips 移除后发送内容正确（沿用现有 slash 引入逻辑，不改注入行为） |
| P1-7 | **消息流组件对齐**（桌面）：day-sep、用户主色气泡、AI 头部（头像/名/时间）、msg-member 竖线、tools 步骤条、ai-meta 复制、thinking 三点、empty+suggest | 与 V7 视觉一致；复制/中断等现有功能不回退 |
| P1-8 | **`/` 面板与确认弹窗视觉对齐**（桌面）：`.slash-palette` kind 徽章/desc/提示行、`.modal` pop 动画、`.confirm` danger-solid | 键盘导航行为不变（已有），仅样式对齐 |
| P1-9 | **App 聊天气泡与页面卡片对齐**：82% 宽、收角 6px、助手侧描边 token、m-who、成员回报标注；sessions/me/devices/settings 页 m-card 化、外观 seg 控件 | 深浅两套均与 V7 `.m-msg/.m-card` 一致 |
| P1-10 | **App 自制 Toast**：含动作按钮版本，替换关键成功路径（配对成功/创建成功/裁决结果） | 与 P1-1 同标准 |
| P1-11 | **残留原生 confirm 清理**（桌面）：`AgentAccountsSection`、`MobileDevicesSection` 2 处 `window.confirm` 换 ConfirmDialog | 全代码库无 window.confirm |
| P1-12 | **触控热区核查**（App）：发送钮、审批按钮、Tab 项、外观 seg ≥44pt；安全区避让复核 | 关键可点元素热区 ≥44pt |

### P2 — Nice to have（动效打磨）

| ID | 需求 | 验收标准 |
|---|---|---|
| P2-1 | 基线动效：弹窗/菜单 pop 动画、err-pill rise、状态 chip pulse、主题切换 0.2s 过渡 | 动效存在且不突兀 |
| P2-2 | `prefers-reduced-motion` 全局降动效 | 系统开启减弱动效后动画趋零 |
| P2-3 | 分位码微动效（填满微弹/错误横摆）、Tab 胶囊底座滑动动效（若 P1 实现 App 自定义 tabbar） | 与 mobile-visual-spec §3.1 一致 |
| P2-4 | 深色 body 顶部靛蓝光晕、配对页网格纹理漂移（60s 循环） | 存在且 respects reduced-motion |
| P2-5 | 细滚动条、button:active 位移、focus-visible accent（桌面全局基线） | 与 V7 基线一致 |
| P2-6 | App 自定义 tabbar（替代原生 setTabBarStyle）：blur 毛玻璃 + 选中胶囊底座 + 会话 Tab warn badge-dot | 涉及导航结构改动，须架构师评估后实施（见 §6-3） |

---

## 5. 明确不做

1. **业务逻辑零改动**：状态流转、`resolve_approval` 等 RPC、协议字段、数据层（store/hooks/relay-client）一律不动；P0-5 的超时自动拒绝仅是前端定时器触发既有 deny 动作。
2. **桌面端已有功能不删**：拖拽调宽、上下文条记忆、设置八分区、引擎探测、配对码生成等全部保留，仅换皮。
3. **App 端主题偏好机制不重写**：system/light/dark 三态与 `uni.onThemeChange` 监听保留，仅换 token 值。
4. **移动端不新增「允许目录」**：保持 allow_once/deny 两决策（V7 原型亦如此），hint 文案引导去桌面端。
5. **不引入外网字体/外部依赖**；uniapp 端不做 H5 专属方案破坏小程序兼容（如 backdrop-filter 需降级方案）。

---

## 6. 待确认问题

1. **审批超时的归属层**：V7 在前端实现 2 分钟倒计时自动 deny。需确认真实 Harness 是否已有超时语义（协议 `approval.required` 是否带 deadline/timeout 字段）。若后端已有：前端只读字段展示倒计时；若没有：前端计时触发既有 deny RPC——请架构师裁决，避免前后端超时不一致。
2. **桌面主题手动切换的持久语义**：裁决 2 说跟随系统；V7 标题栏仍有手动切换钮。建议「跟随系统为初值 + 手动切换后锁定记忆」（与移动端 system/light/dark 对齐），请确认。
3. **App 端 tabbar**：V7 的 blur 毛玻璃 + 胶囊底座 + badge-dot 原生 tabbar 无法承载。是否允许换成自定义 tabbar（涉及页面导航结构，超出纯换皮范围）？若不允许，badge-dot 可用 `uni.setTabBarBadge`（需确认支持 warn 色 dot 样式）降级。
4. **桌面右栏内容映射**：V7 右栏的「产物/变更」是原型 mock（ARTIFACTS/CHANGES）；桌面现有 DetailPanel 的真实数据（引擎探测等）如何映射到 V7 分区结构，请架构师在分解时界定——本 PRD 只约束样式与分区骨架。
5. **浅色主题散落覆盖的清理边界**：P0-1 涉及约 580 行浅色覆盖区改造，若个别组件（如 Markdown 代码块）短期无法 token 化，允许保留显式 `[data-theme=light]` 覆盖但需登记清单，避免长期欠账。

---

*附：本 PRD 所有原型引用行号均指 `prototype/redesign.html`（2244 行版本）。*
