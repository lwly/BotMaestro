# @botmaestro/cli

CLI 入口：`botmaestro`（`serve` / `doctor`）。

上手、端口与数据目录见仓库根 [README.md](../../README.md)。内测勾选见 [docs/INTERNAL-TEST.md](../../docs/INTERNAL-TEST.md)。

```bash
# 仓库根
pnpm --filter @botmaestro/cli build
pnpm exec botmaestro doctor
pnpm exec botmaestro serve    # 或 pnpm serve:prod（含 UI 静态托管）
```

| 命令 | 说明 |
|------|------|
| `serve`（默认） | 启动 Harness |
| `doctor` | 本机三引擎 probe、`BOTMAESTRO_DATA_DIR`（默认 `~/.botmaestro`）可写、`GET /health` |

环境变量与 Harness 一致：`BOTMAESTRO_HOST` / `BOTMAESTRO_PORT` / `BOTMAESTRO_DATA_DIR`。
