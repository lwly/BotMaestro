# 内测清单（对齐 PRD §10）

本清单覆盖本机验收项。自动化门禁可重复跑；人工项需真机或目视核对。M4 用 `pnpm m4:internal`；M5（账号/同步/G11）用 `pnpm m5:gate`。

上手路径见仓库根 [README.md](../README.md)。就绪度总表见 [M0-STATUS.md](M0-STATUS.md)。加密与 TLS 见 [TECH.md §19.5](./TECH.md) / [SERVER.md §6.4](./SERVER.md)。

## 一键入口（推荐）

```bash
# M4：typecheck + m1-gate + m2-gate（不重复实现门禁用例）
pnpm m4:internal

# M5：typecheck + m5-gate（双 dataDir）+ sync-flow
pnpm m5:gate
```

脚本：`scripts/m4-internal.mjs`、`scripts/m5-gate.mjs`。通过后按下方「建议人工顺序」勾选手动项。

## 与 m1-gate / m2-gate / m5-gate 的边界

| 入口 | 职责 | 不要用来… |
|------|------|-----------|
| `m1-gate` | health、多轮、interrupt、重启载 transcript、SSE 相关 | 多频道隔离 / 小队编排 |
| `m2-gate` | 多 Bot/频道隔离、小队编排、引擎通路（默认 stub） | 再写一遍 M1 多轮/interrupt |
| `pnpm m4:internal` | **编排** typecheck + 上两门禁；打印人工指针 | 复制/改写 m1/m2 用例 |
| `pnpm m5:gate` | **编排** typecheck + 双设备/暂停/删云端/transcript 加密 | 复制 m1/m2；公网账号实名 |
| 本清单人工行 | 真机 10 轮、cwd、a11y、双 Harness 目视 | 替代 CI 自动化 |

单独跑门禁（与一键入口等价的子集）：

```bash
pnpm install
pnpm typecheck
pnpm --filter @botmaestro/harness test -- test/m1-gate.test.ts
pnpm --filter @botmaestro/harness test -- test/m2-gate.test.ts
# 或全仓：pnpm test
```

可选真机引擎（不挡 CI / 不挡 `m4:internal` 默认路径）：

```bash
# 去掉 stub、本机已登录 CLI 后：
BOTMAESTRO_M2_LIVE_ENGINES=1 pnpm --filter @botmaestro/harness test -- test/m2-gate.test.ts
```

三引擎 fixture / 探测说明：[engines/README.md](engines/README.md)。

## PRD §10 勾选

| # | 指标 | 类型 | 状态 / 跑法 | 备注 |
|---|------|------|-------------|------|
| 1 | 安装后 10 分钟内完成首个 Bot 对话 | 人工 | ☐ 跟根 README「10 分钟上手」 | 体验项；默认 mock Codex 即可 |
| 2 | 三引擎至少各 10 次成功 turn | 人工 / 可选 live | ☐ | CI 默认 fixture stub（`m2-gate`）；真机见 `BOTMAESTRO_M2_LIVE_ENGINES=1` |
| 3 | 审批路径 100% 覆盖写文件与 shell 类工具 | 人工 | ☐ | 与 harness `approval-flow` 互补；完整工具面本机清单 |
| 4 | 同一 Bot 在工作/个人两频道各 5 轮，历史不串线 | 自动化 | ✅ `m2-gate` | `work:eng` / `personal:eng` |
| 5 | 频道 cwd 变更后，新 turn 使用新目录 | 人工 | ☐ | 核对 Harness 传参 / Driver cwd |
| 6 | 工作频道「研发小队」端到端（队长 → 成员子 turn → 小队 Thread） | 自动化 | ✅ `m2-gate` | mock 分派；UI 可再目视一轮 |
| 7 | 同一队长 Bot 在小队 Thread 与 Bot Thread 各 3 轮，历史不串线 | 自动化 | ✅ `m2-gate` | `work:eng` vs `team:work:squad-dev` |
| 8 | `botmaestro serve` 后 `curl /health`；停进程后 UI 未连接 | 半自动 | ☐ 人工停进程 | `/health` 亦在 `m1-gate` / `m2-gate` |
| 9 | 刷新后同 thread 历史从 `GET /transcripts` 恢复，与 NDJSON 一致 | 自动化 | ✅ `m1-gate` | UI 刷新可再目视 |
| 10 | SSE 断线 30s 内重连补发 / transcript 重放，不串 thread | 自动化 | ✅ `m1-gate` + UI `finalizedTurnIds` | 可辅以 DevTools 断网重连 |
| 11 | （v1.x）第二台设备 5 分钟内阵容一致 | 自动化 + 人工 | ✅ `m5-gate`；人工见下「M5 双设备」 | 两 dataDir / 共享 mock |
| 12 | （v1.x）transcript 同步后第二台可打开完整历史 | 自动化 | ✅ `m5-gate`（all + 可选客户端加密） | 加密开：需同钥 |
| 13 | （v1.x）关闭同步后本机正常；云端可一键删除 | 自动化 + 设置页 | ✅ `m5-gate` 暂停/删云端；UI「暂停同步」「删除云端数据」 | 保留本机默认 |

## 建议人工顺序（本机）

1. `pnpm m4:internal`（或 `pnpm typecheck` + `pnpm test`）
2. `pnpm dev:web` 或 `pnpm serve:prod` → 完成 §10 #1 首个对话（mock 消息即可，无引擎 CLI）
3. `botmaestro doctor` + 停 Harness 核对 UI 未连接横幅与状态点（#8）；恢复服务后应自动重连
4. 审批消息「请执行审批测试」+ 按需补写文件/shell 用例（#3）
5. **a11y（PRD §8）**：出现审批卡片后，Tab 在「允许一次 / 允许目录 / 拒绝」间移动，Enter 激活当前按钮；主要按钮/输入框键盘聚焦可见焦点环；对话框（新建 Bot/频道等）按 Esc 关闭
6. 改频道 cwd 后发一轮，核对工作目录（#5）
7. （可选）装齐并登录三引擎 CLI，跑 live 10 轮（#2）
8. （可选）`pnpm desktop:dev` 冒烟 Electron 壳

## M5 双设备（可重复）

自动化已覆盖两 dataDir 同账号推拉；以下用**两 Harness 实例**做目视补充（非公网、非远程 VM）。

```bash
# 终端 A（设备 A）
export BOTMAESTRO_DATA_DIR=/tmp/bm-device-a
export BOTMAESTRO_SYNC_MOCK_DIR=/tmp/bm-sync-mock
export BOTMAESTRO_PORT=8799
# 可选双设备密文 transcript 同钥：
# export BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY="$(openssl rand -base64 32)"
pnpm --filter @botmaestro/harness dev

# 终端 B（设备 B）— 同 mock 根、不同 dataDir / 端口
export BOTMAESTRO_DATA_DIR=/tmp/bm-device-b
export BOTMAESTRO_SYNC_MOCK_DIR=/tmp/bm-sync-mock
export BOTMAESTRO_PORT=8800
# 若启用加密，与 A 使用同一 BOTMAESTRO_SYNC_CLIENT_ENCRYPT_KEY
pnpm --filter @botmaestro/harness dev
```

勾选：

1. A 设置页注册账号 →「立即同步」推送阵容
2. B 用**同一邮箱密码**登录 → 同步拉取 → 频道 / Bot / 小队名称与 A 一致（§10 #11）
3. A 将 Transcript 设为「全部」（可选勾选客户端加密）→ 同步；B 拉取后可打开历史（#12）
4. A「暂停同步」后改 Bot 名 → B 拉取不变；A 取消暂停再同步后一致
5. A「删除云端数据」→ 本机仍可用；B 再拉不到已删云端副本（#13）
6. 同步失败时设置页出现错误与「失败重试」

TLS 说明：本路径为 **mock 共享目录（仅开发）**；生产 remote 必须 TLS 1.2+（TECH §19.5）。

## 非目标（本清单不验收）

- Playwright 全量浏览器 E2E（TECH §14 可选；冒烟由 `pnpm m4:internal` / `m5:gate` + 上表人工项覆盖）
- 公网生产账号实名；远程 VM
- 三引擎各 10 次真机 turn 的自动化强制（保留人工）
