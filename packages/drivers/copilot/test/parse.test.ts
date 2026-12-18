import { describe, expect, it } from "vitest";
import {
  mapCopilotJsonlText,
  mapCopilotRowToRuntime,
  newMapCopilotStats,
  parseCopilotVersion,
} from "../src/parse.js";

describe("parseCopilotVersion", () => {
  it("提取 0.0.10 (ee9670d) 的版本号", () => {
    expect(parseCopilotVersion("0.0.10 (ee9670d)\n")).toBe("0.0.10");
  });

  it("裸版本号原样返回", () => {
    expect(parseCopilotVersion("0.0.10\n")).toBe("0.0.10");
  });

  it("空输出返回 null", () => {
    expect(parseCopilotVersion("\n")).toBeNull();
  });
});

describe("mapCopilotRowToRuntime", () => {
  const ctx = { threadId: "t1", turnId: "u1" };

  it("assistant.message_delta 映射为 message.delta", () => {
    expect(
      mapCopilotRowToRuntime({ type: "assistant.message_delta", data: { content: "你好" } }, ctx),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "你好" }]);
  });

  it("已有增量时 assistant.message 不再重发整段", () => {
    const stats = newMapCopilotStats();
    mapCopilotRowToRuntime(
      { type: "assistant.message_delta", data: { content: "你好" } },
      ctx,
      stats,
    );
    expect(
      mapCopilotRowToRuntime({ type: "assistant.message", data: { content: "你好" } }, ctx, stats),
    ).toEqual([]);
  });

  it("无增量时 assistant.message 作为正文兜底", () => {
    const stats = newMapCopilotStats();
    expect(
      mapCopilotRowToRuntime({ type: "assistant.message", data: { content: "完整回答" } }, ctx, stats),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "完整回答" }]);
  });

  it("tool.execution_start 映射为 tool.invoked 并带 stepKey", () => {
    expect(
      mapCopilotRowToRuntime(
        {
          type: "tool.execution_start",
          data: { toolCallId: "c1", toolName: "shell", input: { command: "ls" } },
        },
        ctx,
      ),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "shell",
        summary: "ls",
        input: "ls",
        stepKey: "copilot:c1",
      },
    ]);
  });

  it("tool.execution_complete 复用 started 摘要并透出输出", () => {
    const stats = newMapCopilotStats();
    mapCopilotRowToRuntime(
      { type: "tool.execution_start", data: { toolCallId: "c1", toolName: "shell", input: { command: "ls" } } },
      ctx,
      stats,
    );
    expect(
      mapCopilotRowToRuntime(
        { type: "tool.execution_complete", data: { toolCallId: "c1", output: "file1\nfile2" } },
        ctx,
        stats,
      ),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "ToolResult",
        summary: "ls",
        output: "file1\nfile2",
        stepKey: "copilot:c1",
      },
    ]);
  });

  it("tool.execution_complete 失败标记 failed", () => {
    expect(
      mapCopilotRowToRuntime(
        { type: "tool.execution_complete", data: { toolCallId: "c1", isError: true } },
        ctx,
      )[0],
    ).toMatchObject({ type: "tool.invoked", failed: true });
  });

  it("session.error 映射为 turn.failed COPILOT_ERROR", () => {
    expect(
      mapCopilotRowToRuntime(
        { type: "session.error", data: { message: "rate limited" } },
        ctx,
      ),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "COPILOT_ERROR",
        messageZh: "rate limited",
      },
    ]);
  });

  it("result 收尾为 turn.completed", () => {
    expect(
      mapCopilotRowToRuntime(
        { type: "result", data: { sessionId: "s", exitCode: 0 } },
        ctx,
      ),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "turn.completed" }]);
  });

  it("未知类型计入 unhandledTypes", () => {
    const stats = newMapCopilotStats();
    expect(mapCopilotRowToRuntime({ type: "mystery" }, ctx, stats)).toEqual([]);
    expect(stats.unhandledTypes.mystery).toBe(1);
  });
});

describe("mapCopilotJsonlText", () => {
  it("逐行解析 NDJSON 并跳过非 JSON 行", () => {
    const text = [
      JSON.stringify({ type: "assistant.message_delta", data: { content: "好的" } }),
      "[info] starting session",
      JSON.stringify({ type: "result", data: { sessionId: "s", exitCode: 0 } }),
      "",
    ].join("\n");
    const events = mapCopilotJsonlText(text, { threadId: "t1", turnId: "u1" });
    expect(events.map((ev) => ev.type)).toEqual(["message.delta", "turn.completed"]);
  });
});
