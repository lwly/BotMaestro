import { describe, expect, it } from "vitest";
import {
  mapOpencodeJsonlText,
  mapOpencodeRowToRuntime,
  newMapOpencodeStats,
  parseOpencodeModels,
  parseOpencodeVersion,
} from "../src/parse.js";

describe("parseOpencodeVersion", () => {
  it("提取第一行版本输出", () => {
    expect(parseOpencodeVersion("1.14.25\n")).toBe("1.14.25");
  });

  it("空输出返回 null", () => {
    expect(parseOpencodeVersion("\n")).toBeNull();
  });
});

describe("parseOpencodeModels", () => {
  it("解析 provider/model 行并去重排序", () => {
    const out = [
      "opencode/big-pickle",
      "opencode/gpt-5-nano",
      "opencode/gpt-5-nano",
      "",
      "Options:",
      "--help",
    ].join("\n");
    expect(parseOpencodeModels(out)).toEqual([
      "opencode/big-pickle",
      "opencode/gpt-5-nano",
    ]);
  });

  it("忽略无 provider 前缀的行", () => {
    expect(parseOpencodeModels("plain-model\n")).toEqual([]);
  });
});

describe("mapOpencodeRowToRuntime", () => {
  const ctx = { threadId: "t1", turnId: "u1" };

  it("step_start / step_finish / reasoning 不产出事件", () => {
    expect(mapOpencodeRowToRuntime({ type: "step_start", part: { type: "step-start" } }, ctx)).toEqual([]);
    expect(mapOpencodeRowToRuntime({ type: "step_finish", part: { type: "step-finish" } }, ctx)).toEqual([]);
    expect(mapOpencodeRowToRuntime({ type: "reasoning", part: { type: "reasoning", text: "想" } }, ctx)).toEqual([]);
  });

  it("text 事件映射为 message.delta", () => {
    const row = {
      type: "text",
      timestamp: 1,
      sessionID: "ses",
      part: { type: "text", text: "好的", time: { end: 2 } },
    };
    expect(mapOpencodeRowToRuntime(row, ctx)).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "好的" },
    ]);
  });

  it("tool_use 完成事件映射为 tool.invoked 并带输出", () => {
    const row = {
      type: "tool_use",
      part: {
        id: "part_1",
        type: "tool",
        tool: "bash",
        state: { status: "completed", input: { command: "ls" }, output: "a\nb" },
      },
    };
    expect(mapOpencodeRowToRuntime(row, ctx)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "bash",
        summary: "ls",
        input: "ls",
        output: "a\nb",
        stepKey: "opencode:part_1",
      },
    ]);
  });

  it("tool_use 错误状态标记 failed 并以错误信息为摘要", () => {
    const row = {
      type: "tool_use",
      part: {
        id: "part_2",
        type: "tool",
        tool: "bash",
        state: { status: "error", input: { command: "boom" }, error: "command failed" },
      },
    };
    const events = mapOpencodeRowToRuntime(row, ctx);
    expect(events[0]).toMatchObject({
      type: "tool.invoked",
      failed: true,
      summary: "command failed",
    });
  });

  it("error 事件映射为 turn.failed（优先 data.message）", () => {
    const row = {
      type: "error",
      error: { name: "APIError", data: { message: "Upstream request failed: Model is unavailable." } },
    };
    expect(mapOpencodeRowToRuntime(row, ctx)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "OPENCODE_ERROR",
        messageZh: "Upstream request failed: Model is unavailable.",
      },
    ]);
  });

  it("未知类型计入 unhandledTypes", () => {
    const stats = newMapOpencodeStats();
    expect(mapOpencodeRowToRuntime({ type: "mystery" }, ctx, stats)).toEqual([]);
    expect(stats.unhandledTypes.mystery).toBe(1);
  });
});

describe("mapOpencodeJsonlText", () => {
  it("逐行解析 NDJSON 并跳过非 JSON 行（权限提示等 UI 输出）", () => {
    const text = [
      JSON.stringify({ type: "step_start", part: { type: "step-start" } }),
      "! permission requested: bash (rm -rf); auto-rejecting",
      JSON.stringify({ type: "text", part: { type: "text", text: "好的", time: { end: 1 } } }),
      JSON.stringify({ type: "step_finish", part: { type: "step-finish" } }),
      "",
    ].join("\n");
    const events = mapOpencodeJsonlText(text, { threadId: "t1", turnId: "u1" });
    expect(events.map((ev) => ev.type)).toEqual(["message.delta"]);
  });
});
