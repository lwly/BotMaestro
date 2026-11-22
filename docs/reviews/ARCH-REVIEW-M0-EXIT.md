# 架构评审：M0 退出 / 进入 M1 开发就绪度

| 字段 | 内容 |
|------|------|
| 评审人 | 高见远（架构师） |
| 日期 | 2026-11-22 |
| 对象 | BotMaestro M0 产出（docs/ + packages/ + prototype/ + CI） |
| 范围 | 仅分析评审，不含实现代码 |
| 评审依据 | PRD.md v0.5 · TECH.md v0.1 · SERVER.md v0.1 · M0-STATUS.md · docs/engines/* · packages/* 实码 · .github/workflows/ci.yml |

---

## 1. 总体结论

**判定：⚠️ 可进入 M1，但有前置项**（置信度：中高，约 0.8）

**核心理由：**

1. **文档体系完备且质量高**：PRD v0.5 覆盖 G1–G8、F-* 需求表、完整 HTTP 路由表（§4.9.4）、里程碑与 12 项开放问题；SERVER.md 给出 Harness 模块划分、分层职责、核心时序（§5.1–5.3）、错误码表（§10.2）与 S1–S4 分期，颗粒度足以直接指导编码。
2. **代码骨架与 M0-STATUS.md 描述一致，无虚报**：逐文件核对了 packages/protocol、harness、cli、ui、drivers 的关键实现，M0-STATUS.md 声称的 9 个 ✅ 项全部属实；且它诚实标注了缺口（fixture 待录、审批/interrupt 待做），未见夸大。
3. **测试真实可跑**：`pnpm test` 本机通过（protocol 5 例 + harness 2 例，共 7 例），CI（ci.yml:20-22）执行 `pnpm build && pnpm test`。
4. **但有 3 类前置项未闭环**：① Codex 真实 stdout fixture 未录制（OQ-1 只关了一半），审批在 `codex exec` 非交互模式下的映射机制完全未决；② Harness 代码存在若干 M1 会踩中的实现缺口（详见 §3.2）；③ Codex 多轮上下文延续策略（session resume vs 每轮重注入 history）在所有文档中均未决策。

**结论**：不需要返工 M0；建议用 2–3 天完成 §5 前置清单后正式进入 M1 编码。

---

## 2. 文档完备度评估

### 2.1 足以支撑 M1 的部分 ✅

| 文档 | 评价 | 证据 |
|------|------|------|
| PRD.md v0.5 | 需求侧完备。M1 范围（Harness S1–S2）有明确验收（§9、§10）；API 一览（§4.9.4）与 SERVER.md §6.1 一致；审批需求 F-APR-01~04 明确「默认拒绝 5 分钟超时」 | PRD.md:651（M1 里程碑）、:466-489（路由表） |
| TECH.md | 选型已定（Hono、NDJSON、Zod、Vitest，TECH.md:100-107）；事件协议信封格式（§6.1）、审批闭环时序（§6.3）、M1 门禁（§15：「10 轮连续对话；interrupt 有效；transcript 重启可载」）清晰 | TECH.md:484-485 |
| SERVER.md | 对 M1 最关键。S1.1–S1.8 / S2.1–S2.5 逐项可执行（SERVER.md:487-508）；NDJSON 行类型（§8.2）、原子写策略（§8.3）、配置优先级（§9.1）、AppError 映射表（§10.2）齐备 | SERVER.md:392-404、:449-457 |
| docs/engines/* | Codex 探测与非交互命令已固化：`codex exec --json`（codex.md:18）；CodeBuddy `codebuddy -p --output-format stream-json`（codebuddy.md:15） | |

### 2.2 缺失或含糊、影响 M1 的部分 ⚠️

| # | 问题 | 证据 | 影响 |
|---|------|------|------|
| D1 | **Codex 真实 stdout fixture 未录制**。codex.md:44 明说「M0 尚未录制真实 `exec --json` 流水」，映射表标为「示意」（codex.md:46-52）。真实 JSONL 事件类型名未知 | codex.md:42-53 | **M1 最大不确定点**：真实 Codex Driver（S2.1）的解析器无验收基准，测试只能靠 mock |
| D2 | **Codex 非交互模式的审批机制未决**。`codex exec` 是一次性非交互执行，CLI 自身的 approval/sandbox 模型（`-c` 配置、sandbox 策略）如何映射为 `approval.required` RuntimeEvent，三份文档均未回答。PRD G3 要求「Shell/写文件必须经 Allow/Deny」，若 Codex 在 exec 模式下不产生审批事件，M1 的「审批」交付物只能做 Broker + mock 演示 | codex.md 全文无审批字段说明；TECH.md:284 仅一句「Adapter 输出统一映射」 | M1「审批」验收口径含糊，需在 M1 启动时明确（建议增设 OQ 或并入 OQ-1） |
| D3 | **多轮上下文延续策略未决策**。每个 turn = 一次新 `codex exec` 进程，如何携带历史（`codex exec resume`？还是 Harness 拼 history 进 prompt？）未定。TECH.md:266 只写「history（从 transcript 截断，token 预算策略 v1：最近 N 条或字符上限）」，但 Codex 是否原生 resume 优先未说 | TECH.md:266；codex.md:27 仅列有 `codex exec resume` 子命令 | 影响 CodexDriver 的 turn 构造设计与 NDJSON 索引；M1 第二轮对话即会遇到 |
| D4 | **OQ-2（登录态探测）M1 到期但方案未落**。codex.md:39 样例显示本机 `codex doctor` auth 项本身是 ✗ 状态（auth env var missing），`loggedIn` 的判定规则（解析 doctor 输出？检查 keyring？）未文档化 | codex.md:36-40；PRD.md:683（OQ-2 截止 M1） | `/health` 与 `engine.unavailable` 的准确性受影响；M1 内必须解决 |
| D5 | OpenAPI 草案过薄：`packages/protocol/openapi/openapi.json` 仅收录 `/health`、`/settings` 两条 path，messages/SSE/transcripts 未收录（文件内 description 自称「完整路由见 SERVER.md §6.1」）。与 TECH.md §16「breaking change 须同步 bump protocol」的契约优先策略不匹配 | openapi.json:11-30 | M1 期间路由会快速增加，建议至少把 S1–S2 的 6 条路由补齐，作为 Harness/UI 双端契约 |
| D6 | Cursor / CodeBuddy 无任何 stdout 记录（cursor.md:33「未决」、codebuddy.md:37「待录制」）——**但这是 M2 范围，不阻塞 M1**，M0-STATUS.md:9 已如实标注 | — | 无 |

### 2.3 结论

**文档完备度：足以支撑 M1 开发（有 4 项前置澄清，见 §5）**。SERVER.md 的 S1/S2 任务表 + PRD §4.9.4 路由表 + TECH §6 事件协议三者互相咬合，工程师可以直接开工；Codex 真实协议样例（D1/D2/D3/D4）是唯一必须先补的知识盲区。

---

## 3. 代码骨架完备度（实码核查）

### 3.1 与 M0-STATUS.md 对照：属实 ✅

| M0-STATUS 声称 | 实码验证 | 判定 |
|----------------|----------|------|
| pnpm workspace | 根 `package.json` + `pnpm-workspace.yaml`（packages/*、packages/drivers/*） | ✅ |
| protocol：事件/DTO/Zod/OpenAPI | `src/events.ts` 12 类 RuntimeEvent discriminated union（events.ts:124-137）；`ids.ts` 三种 threadId 函数与 TECH §5.1 一致；`api.ts` 全量 DTO；`errors.ts` 8 个错误码与 SERVER.md §10.2 完全对应；`assignments.ts` 已含 `botmaestro-assignments` fenced block 解析器（M2 提前就绪） | ✅ |
| GET /health | `routes/health.ts:12-20` 返回 ok/version/dataDir/engines | ✅ |
| 单 Bot 发消息 | `routes/messages.ts` → `ChatService.sendBotMessage` → `buildTurnContext`（cwd/prompt 拼接符合 PRD §3.1：turn-context.ts:13-14）→ 202 | ✅ |
| SSE + 15s ping + `?since=` 重放 | `routes/events.ts`：先从 transcript 重放（:18-31）、订阅 hub（:34-41）、15s ping（:43-45）、abort 清理（:47-53）；`EventHub.publish` 逐事件追加 NDJSON 后扇出（event-hub.ts:39-52），与 F-SRV-23「持久化事件」一致 | ✅ |
| mock Driver + NDJSON | `CodexMockDriver`（fixture 回放，mock-driver.ts）+ `TranscriptStore` per-file 写队列（transcript-store.ts:18-29） | ✅ |
| 最小 React UI | `App.tsx` + `useHarnessChat.ts`：health 探测、transcript 首屏恢复、EventSource + lastEventId、409 提示，UI 中文文案 | ✅ |
| CLI serve/doctor | `cli.ts` serve 动态 import harness/dist/main.js；doctor 查 /health | ✅（doctor 有偏差，见 C5） |
| CI | ci.yml：pnpm install → build → test | ✅ |
| 小队编排 ⏸️ / Electron ❌ | 确未实现，与声明一致 | ✅ 诚实 |

测试实跑：`pnpm test` → 7/7 通过（2026-11-22 本机执行）。git 状态：M0 提交 `7842264` 之外有未提交的工作区变更（cli/、app-context.ts、M0-STATUS.md 等），**建议先提交固化**。

### 3.2 实码缺口（M0-STATUS 未覆盖、M1 会踩中）⚠️

| # | 缺口 | 证据 | 严重度 |
|---|------|------|--------|
| C1 | **TurnManager 状态泄漏竞态**：`startBotTurn` 中 sink 回调在 `startTurn` resolve **之前**就已注册（turn-manager.ts:39-48），若 mock/真实 driver 在返回前同步发 `turn.completed`，`activeByThread.delete` 先执行、`set`（:51）后执行 → 残留脏 entry，该 thread 永远 409「生成中」。此外 driver 异常退出不发 completed/failed 时 entry 也永久泄漏 | turn-manager.ts:22-58 | **高**（真实 Driver 下必现场景之一） |
| C2 | **全局并发上限未实现**：`maxGlobalActiveTurns: 8` 在 config.ts:27 定义但 TurnManager 从未检查，`TOO_MANY_TURNS`（429，F-SRV-21）无从触发 | turn-manager.ts 全文 | 中（M1 单 thread 也应顺手补） |
| C3 | **interrupt 无路由**：`TurnManager.interruptTurn` 已实现（turn-manager.ts:60-69）但 `server.ts` 未挂 `POST /turns/:turnId/interrupt`；M0-STATUS 也承认「审批 + interrupt」是前置项 | server.ts:32-34（仅挂 3 组路由） | 高（M1 门禁「interrupt 有效」） |
| C4 | **transcript 文件名含冒号**：`TranscriptStore.filePath` 用原始 threadId（`work:eng`），Windows 文件名不允许 `:`。PRD §4.3.5 明确规定为 `threads/<channelId>_<botId>.ndjson` 下划线格式，实码未遵守 | transcript-store.ts:14-16 vs PRD.md:288-290 | **高**（M3 Windows 打包前必须改，且越晚改迁移成本越大——建议 M1 初立即改） |
| C5 | `doctor` 偏差：PRD F-SRV-04 要求 doctor 本机探测三引擎 `probe()`，实码只 HTTP 查 /health（cli.ts:6-19）。P2，但 M1 做 `/engines/status`（S2.4）时应对齐 | cli.ts:10-13 | 低 |
| C6 | **无优雅关闭**：F-SRV-03（P0）未实现——main.ts 无 SIGINT/SIGTERM handler，不做 cancelAll/flush | main.ts:8-28 | 中（M1 `botmaestro serve` 形态下应有） |
| C7 | UI `linesToItems` 对 `message.delta` 单独成条的 fixture 顺序敏感（useHarnessChat.ts:23-54），且 SSE 重连后 replay 与 live 事件可能重复渲染（`live-<turnId>` 与 replay 的 turn 聚合未去重）。M1 引入真实流式后需统一「重放 = 聚合渲染」路径 | useHarnessChat.ts:67-107 | 中 |
| C8 | `Registry.load` 只加载被频道引用的 Bot（registry.ts:12-21）；Bot/Channel CRUD（S1.3/S3.1）尚未开始——符合 M0 范围，此处仅记录 | registry.ts:9-24 | 信息项 |
| C9 | 测试覆盖薄：仅 7 例（protocol 5 + harness 2），无 SSE 订阅/重放、409 冲突、THREAD_BUSY、审批超时用例。SERVER.md §12 要求的「mock driver 3 delta → SSE 3 条 → NDJSON 3 行」端到端测试尚未写 | test/ 仅 health + message-flow | 中（M1 补齐） |

### 3.3 结论

**代码骨架完备度：与 M0-STATUS.md 一致、无虚报；但存在 3 个高严重度实现缺口（C1/C3/C4）必须在 M1 前期修复**。整体代码质量良好：分层清晰（routes→services→runtime→persistence）、protocol 单一契约源、错误体格式统一（error-handler.ts 与 TECH §9.2 一致）、原子写实现正确（json-store.ts:18-22）。

---

## 4. 风险与开放问题分析

### 4.1 OQ-1~12 对 M1 的阻塞性判定

| OQ | 内容 | 截止 | 是否阻塞 M1 | 说明 |
|----|------|------|-------------|------|
| OQ-1 | 三引擎非交互与 stream 参数 | M0 前 | **半阻塞** | 命令已固化（engines/README.md），但 Codex stdout 事件 schema 未录制（D1）。**M1 的 S2.1 直接依赖** |
| OQ-2 | 登录态探测 | M1 | **阻塞（M1 内必须关闭）** | `/health`、`engine.unavailable`、`/engines/status` 都依赖它；codex doctor 输出解析规则待定（D4） |
| OQ-3 | 产品名 | 已定 BotMaestro | 否 | — |
| OQ-4 | prompt 冲突优先级 | M2 | 否 | TECH §17 已建议固定拼接顺序 |
| OQ-5 | 空阵容频道 | M2 | 否 | — |
| OQ-6 | 队长分派协议 | M2 | 否 | **已有建议方案**：`botmaestro-assignments` JSON block（TECH §8.2），且 `protocol/src/assignments.ts` 解析器已实现——M2 风险已大幅降级 |
| OQ-7 | 成员失败策略 | M2 | 否 | TECH §8.3 已有建议（跳过 + 标注） |
| OQ-8 | 成员串行/并行 | M3 | 否 | v1 强制串行已定（TECH §17） |
| OQ-9~12 | 账号/同步/云 | M5 前 | 否 | v1.x 范围 |

**结论：真正卡 M1 的只有 OQ-1（Codex 流协议样例）与 OQ-2（登录探测）；另有一个文档未登记的隐含问题——Codex 非交互审批映射（D2）与多轮上下文延续（D3），建议补充立项。**

### 4.2 三引擎协议不确定性的缓解建议

1. **协议发现前置**：M1 第一个任务就是录制真实 fixture（见 §5 前置项 1），把「示意映射表」变成「实测映射表」，CodexDriver 的单元测试直接消费该 fixture（TECH §14 已规划「录制 stdout fixture → 事件序列快照」）。
2. **Driver 容错**：JSONL 解析器对未知 `type` 行采用「跳过 + 计数日志」而非报错，协议漂移时只降级不崩溃（对齐 TECH §16「版本探测 + Adapter 版本分支」）。
3. **审批双轨**：Broker 按 SPI 实现（`respondApproval` 已在 driver-core/spi.ts:36 定义）；Codex 若短期无法产生原生审批事件，M1 验收口径改为「Broker + mock driver 审批闭环 + 审计落盘」，真实 Codex 审批映射顺延到 fixture 录制后（最多 M1 尾 / M2 头），需总监确认此口径。
4. **M2 引擎**：Cursor/CodeBuddy 保持 `engine.unavailable` 占位（DriverHost.probeAll 已支持未注册引擎返回占位结果，driver-host.ts:23-36），协议调研并行不阻塞主线。

---

## 5. 进入 M1 的前置清单（按优先级）

| # | 事项 | 理由 | 估时 |
|---|------|------|------|
| **P1** | **录制 Codex `exec --json` 真实 fixture ≥50 行**（含至少一次工具调用/审批类事件），固化 JSONL type → RuntimeEvent 映射表，更新 codex.md；同时记录多轮延续方案（`exec resume` 实测）与登录探测规则（解析 `codex doctor`），关闭 OQ-1 的 Codex 部分 + OQ-2 | S2.1 真实 Driver 的唯一验收基准；D1–D4 全部依赖 | 0.5–1 天 |
| **P2** | **修复 C1/C2/C3**：TurnManager 用 `try/finally` + driver 结束信号双重清理；补 `POST /turns/:turnId/interrupt` 路由；实现全局并发上限（429） | M1 门禁「interrupt 有效」；防 409 死锁 | 0.5 天 |
| **P3** | **transcript 文件名改下划线格式**（`<channelId>_<botId>.ndjson`，对齐 PRD §4.3.5），M1 初改避免数据迁移 | C4；Windows 目标平台 | 0.5 天 |
| **P4** | **补齐 M1 路由的 OpenAPI**（messages、events、transcripts、turns、approvals 五条 path），确立 protocol-first 契约 | D5；SERVER.md §14「先改 protocol 再改 Harness 再改 UI」 | 0.5 天 |
| **P5** | **提交当前未入库的工作区变更**（cli/、app-context.ts、M0-STATUS.md、CI 等），打 M0 tag | git 工作区大量未提交文件，评审基准需固化 | 0.1 天 |
| P6（可并入 M1） | 明确 M1 审批验收口径（Broker + mock 闭环 vs Codex 真实审批），若降级口径需总监确认 | D2 | 决策 0.5h |
| P7（可并入 M1） | 增加优雅关闭 SIGTERM handler（F-SRV-03） | `botmaestro serve` 生产形态 | 0.5 天 |

---

## 6. 建议 M1 任务分解（2 周，依赖有序）

> 对齐 SERVER.md S1/S2 分期，并纳入本评审发现的缺口。

| # | 任务 | 内容 | 依赖 | 优先级 |
|---|------|------|------|--------|
| **T1** | M0 收尾 + 协议发现 | 提交工作区；录制 Codex fixture；固化映射表/登录探测/多轮延续方案；补 OpenAPI M1 路由；transcript 文件名改造 | — | P0 |
| **T2** | Harness 加固 | TurnManager 清理竞态 + 全局并发上限 + interrupt 路由 + SIGTERM 优雅关闭；补 THREAD_BUSY / interrupt / SSE 重放测试 | T1 | P0 |
| **T3** | 真实 CodexDriver | spawn `codex exec --json`；JSONL 分帧解析状态机（未知 type 容错）；probe（--version + doctor auth）；fixture 回放单测；接入 DriverHost 替换 mock | T1, T2 | P0 |
| **T4** | 审批闭环 | PermissionBroker（Deferred Map + 5min 超时 deny）+ `POST /approvals/:id` + 审计落盘 `approvals/` + allow_dir 规则表；Codex 审批事件映射（若 P6 决策降级则先 mock driver 演示） | T3 | P0 |
| **T5** | serve + Web 聊天门禁 | `botmaestro serve` 托管 ui/dist；UI 支持引擎状态展示、interrupt 按钮、审批卡片；SSE 断线 Last-Event-ID 重连去重（C7）；跑 M1 门禁：10 轮对话 / interrupt 有效 / 重启 transcript 可载 | T3, T4 | P0 |

**M1 出口检查**：PRD §10 相关指标（`curl /health`、刷新恢复历史、SSE 断线重连不串 thread）+ TECH §15 门禁。

---

## 附：核查过的关键文件清单

- 文档：PRD.md、TECH.md、SERVER.md、M0-STATUS.md、docs/engines/{README,codex,cursor,codebuddy}.md
- protocol：src/{events,ids,api,errors,common,assignments}.ts、openapi/openapi.json、tests（2 文件）
- harness：src/{main,config,app-context}.ts、http/server.ts、http/middleware/error-handler.ts、http/routes/{health,messages,events}.ts、domain/{registry,turn-context}.ts、services/chat-service.ts、runtime/{turn-manager,driver-host}.ts、events/event-hub.ts、persistence/{data-dir,json-store,transcript-store,seed}.ts、test/{health,message-flow}.test.ts
- drivers：core/src/spi.ts、codex/src/{mock-driver}.ts、codex/fixtures/demo-turn.jsonl
- ui：src/{App.tsx,api.ts,hooks/useHarnessChat.ts}、vite.config.ts
- cli：src/cli.ts；根：package.json、pnpm-workspace.yaml、.github/workflows/ci.yml
- 验证动作：`pnpm test` 全绿（7/7）；`git log` / `git status` 核对提交状态
