# BotMaestro 交互原型

桌面与手机端的高保真交互原型，对应 `packages/ui` 和 `apps/mobile-uniapp`。视觉采用深色开发者工作台，交互与种子数据用于演示，不需要构建，也不加载外网字体。

打开 [index.html](./index.html)。右上角切换 **电脑 / 手机**。数据在 `localStorage`（`botmaestro_prototype_v5`）。旧键不会沿用。

| 画面 | 对应代码 |
|------|----------|
| 电脑：项目树 → 会话 | `App.tsx`。详情和上下文条默认收起 |
| 电脑：设置弹窗 | 账号、同步、远程指挥、Bot、小队、技能、MCP、引擎密钥 |
| 电脑：输入框 | 拖高示意、`/` 引入这一轮技能和 MCP、图片标签、停止 / 发送 |
| 手机：会话 / 设备 / 我的 | `pages/sessions`、`devices`、`me` |
| 手机：配对 | 6 位码必须带加密密钥；扫码只是示意 |

当前原型默认打开桌面会话。右上角可以切换桌面和手机预览，设置、项目和会话弹窗均可交互。旧的 [settings.html](./settings.html)、[new-bot.html](./new-bot.html) 会跳进主界面。

## 重设计版

[redesign.html](./redesign.html) 是一版全新的视觉方案（深岩灰 + 荧光绿，单文件、无依赖），交互能力与本版对齐：项目树、会话菜单、小队、审批卡片、`/` 技能与 MCP 引入、设置八个分区、手机配对与远程指挥。`localStorage` 键为 `botmaestro_prototype_v6`。

```bash
open prototype/index.html
```

产品说明：[../docs/PRD.md](../docs/PRD.md)
