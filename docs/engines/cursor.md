# Cursor Agent CLI（OQ-1）

**记录环境**：macOS · `cursor` 位于 `~/.local/bin/cursor`

## 探测

```bash
cursor agent --help
```

样例输出（2026-11-22）：

```text
Usage: agent agent [options] [prompt...]
Start the Cursor Agent
Arguments:
  prompt      Initial prompt for the agent
Options:
  -h, --help  Display help for command
```

```bash
cursor --version
# 在无 Cursor IDE 安装时可能报错并提示使用 cursor agent
```

## 非交互 turn（草案）

```bash
cursor agent "简要说明当前目录结构"
```

**未决**：流式协议（ACP / JSONL）与审批事件字段需在成功跑通一轮后录制 fixture。M2 前 Driver 仅返回 `engine.unavailable` 或占位探测。

## Harness 计划

1. `probe`：`cursor agent --help` 退出码 0 → `installed: true`
2. `startTurn`：解析 stdout（待 OQ-1 关闭）
3. `interrupt`：SIGTERM 子进程

## stdout 样例

*待补充。* 目标路径：`docs/engines/fixtures/cursor-agent.jsonl`