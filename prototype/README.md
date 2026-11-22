# BotMaestro 高保真原型

静态 HTML + `app.js`，无需构建。需联网加载字体与 Lucide 图标。

| 页面 | 文件 | 说明 |
|------|------|------|
| 主界面 | [index.html](./index.html) | **频道 + 小队**：Tab、小队（队长/成员）、独立会话、管理弹窗 + Bot/审批/设置 |
| 新建 Bot | [new-bot.html](./new-bot.html) | 独立新建页（写入 localStorage 后回主界面） |
| 设置 | [settings.html](./settings.html) | 四个 Tab 可切换，保存/检测引擎/重置 PATH |

数据：`localStorage`（`botmaestro_prototype_workspace`）。旧数据会自动迁移。设置/关于 → **重置演示数据**。

### 主界面操作速查

| 操作 | 方式 |
|------|------|
| 切换频道 | 侧栏顶部 Tab；**+** 新建；**右键 Tab** 编辑/删除 |
| 管理频道 | 「管理频道」→ 名称、共享指令、cwd、小队与 Bot 勾选 |
| 小队 | 「新建小队」→ 队长 + 成员；侧栏小队分区；发消息由队长接单（原型模拟分派） |
| 切换联系人 | 点击小队或 Bot（各频道会话独立） |
| 置顶/删除/复制 | 右侧 **右键** Bot |
| 审批 | 对话内 **允许 / 仅一次 / 拒绝** |
| 模型 | 顶栏模型下拉 |
| 更多 | 中断 / 清空会话 / 导出 JSON |
| Harness | 点击「已连接」切换示意状态 |
| 新建 / 设置 | 侧栏按钮 → 弹窗（含 Tab） |
| 主题 | 右上角「切换浅色/深色」 |

PRD：[../docs/PRD.md](../docs/PRD.md)

```bash
open prototype/index.html   # macOS
start prototype\index.html  # Windows
```