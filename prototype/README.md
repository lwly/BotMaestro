# BotMaestro 高保真原型

静态页面，对齐当前桌面端（`packages/ui`）和手机端（`apps/mobile-uniapp`）。不需要构建，也不加载外网字体。

打开 [index.html](./index.html)。右上角切换 **电脑 / 手机**。数据在 `localStorage`（`botmaestro_prototype_v5`）。旧键不会沿用。

| 画面 | 对应代码 |
|------|----------|
| 电脑：项目树 → 会话 | `App.tsx`。详情和上下文条默认收起 |
| 电脑：设置弹窗 | 账号、同步、远程指挥、Bot、小队、技能、MCP、引擎密钥 |
| 电脑：输入框 | 拖高示意、`/` 引入这一轮技能和 MCP、图片标签、停止 / 发送 |
| 手机：会话 / 设备 / 我的 | `pages/sessions`、`devices`、`me` |
| 手机：配对 | 6 位码必须带加密密钥；扫码只是示意 |

旧的 [settings.html](./settings.html)、[new-bot.html](./new-bot.html) 会跳进主界面。

```bash
open prototype/index.html
```

产品说明：[../docs/PRD.md](../docs/PRD.md)
