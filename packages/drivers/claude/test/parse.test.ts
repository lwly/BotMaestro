import { describe, expect, it } from "vitest";
import {
  mapClaudeJsonlText,
  mapClaudeRowToRuntime,
  newMapClaudeStats,
  parseClaudeVersion,
  summarizeToolInput,
} from "../src/parse.js";

describe("parseClaudeVersion", () => {
  it("提取第一行版本输出", () => {
    expect(parseClaudeVersion("2.1.168 (Claude Code)\n")).toBe("2.1.168 (Claude Code)");
  });

  it("空输出返回 null", () => {
    expect(parseClaudeVersion("\n")).toBeNull();
  });
});

describe("mapClaudeRowToRuntime", () => {
  const ctx = { threadId: "t1", turnId: "u1" };

  it("system init 行不产出事件", () => {
    const row = { type: "system", subtype: "init", cwd: "/tmp" };
    expect(mapClaudeRowToRuntime(row, ctx)).toEqual([]);
  });

  it("assistant 文本块映射为 message.delta", () => {
    const row = {
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: "你好" }] },
    };
    expect(mapClaudeRowToRuntime(row, ctx)).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "你好" },
    ]);
  });

  it("assistant tool_use 块映射为 tool.invoked 并记录 stepKey 摘要", () => {
    const stats = newMapClaudeStats();
    const row = {
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls -la" } },
        ],
      },
    };
    const events = mapClaudeRowToRuntime(row, ctx, stats);
    expect(events).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "Bash",
        summary: "ls -la",
        input: "ls -la",
        stepKey: "claude:toolu_1",
      },
    ]);
  });

  it("user tool_result 行更新对应步骤的输出与失败标记", () => {
    const stats = newMapClaudeStats();
    stats.stepSummaries.set("claude:toolu_1", "ls -la");
    const row = {
      type: "user",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: "total 0",
            is_error: true,
          },
        ],
      },
    };
    const events = mapClaudeRowToRuntime(row, ctx, stats);
    expect(events).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "ToolResult",
        summary: "ls -la",
        output: "total 0",
        failed: true,
        stepKey: "claude:toolu_1",
      },
    ]);
  });

  it("result success 映射为 turn.completed", () => {
    const row = { type: "result", subtype: "success", is_error: false, result: "完成" };
    expect(mapClaudeRowToRuntime(row, ctx)).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "turn.completed" },
    ]);
  });

  it("result 错误子类型映射为 turn.failed", () => {
    const row = { type: "result", subtype: "error_during_execution", is_error: true, result: "炸了" };
    expect(mapClaudeRowToRuntime(row, ctx)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "CLAUDE_ERROR",
        messageZh: "炸了",
      },
    ]);
  });

  it("未知类型计入 unhandledTypes", () => {
    const stats = newMapClaudeStats();
    expect(mapClaudeRowToRuntime({ type: "mystery" }, ctx, stats)).toEqual([]);
    expect(stats.unhandledTypes.mystery).toBe(1);
  });
});

describe("mapClaudeJsonlText", () => {
  it("逐行解析 NDJSON 并跳过非 JSON 行", () => {
    const text = [
      JSON.stringify({ type: "system", subtype: "init" }),
      "这不是 JSON",
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "好的" }] },
      }),
      JSON.stringify({ type: "result", subtype: "success", is_error: false }),
      "",
    ].join("\n");
    const events = mapClaudeJsonlText(text, { threadId: "t1", turnId: "u1" });
    expect(events.map((ev) => ev.type)).toEqual(["message.delta", "turn.completed"]);
  });
});

describe("summarizeToolInput", () => {
  it("优先取命令/路径等字段", () => {
    expect(summarizeToolInput("Bash", { command: "git status" })).toEqual({
      summary: "git status",
      input: "git status",
    });
    expect(summarizeToolInput("Read", { file_path: "/tmp/a.md" }).summary).toBe("/tmp/a.md");
  });

  it("无可用字段时回退工具名并截断超长摘要", () => {
    expect(summarizeToolInput("WebSearch", { other: 1 })).toEqual({
      summary: "WebSearch",
    });
    const long = "x".repeat(200);
    expect(summarizeToolInput("Bash", { command: long }).summary).toBe(
      `${"x".repeat(117)}...`,
    );
  });
});
