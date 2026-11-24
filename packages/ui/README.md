# @botmaestro/ui

React + Vite 三栏 Web UI（频道 / Bot·小队 / 对话与详情）。API 与 SSE 走 Harness。

完整安装与 10 分钟对话路径见仓库根 [README.md](../../README.md)。桌面壳见 [../desktop/README.md](../desktop/README.md)。

```bash
# 仓库根：开发（推荐）
pnpm dev:web          # UI :5173 → 代理 Harness :8799

# 仅 UI
pnpm --filter @botmaestro/ui dev
pnpm --filter @botmaestro/ui build
```

生产单端口：`pnpm serve:prod` → Harness 托管本包 `dist`（http://127.0.0.1:8799）。
