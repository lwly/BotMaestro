import { describe, expect, it } from "vitest";
import {
  mapGeminiJsonlText,
  mapGeminiRowToRuntime,
  newMapGeminiStats,
  parseGeminiModels,
  parseGeminiVersion,
} from "../src/parse.js";

describe("parseGeminiVersion", () => {
  it("提取 gemini - 0.14.0 的版本号", () => {
    expect(parseGeminiVersion("gemini - 0.14.0\n")).toBe("0.14.0");
  });

  it("裸版本号原样返回", () => {
    expect(parseGeminiVersion("0.14.0\n")).toBe("0.14.0");
  });

  it("空输出返回 null", () => {
    expect(parseGeminiVersion("\n")).toBeNull();
  });
});

describe("parseGeminiModels", () => {
  it("解析 JSON 字符串数组", () => {
    expect(parseGeminiModels('["gemini-3-pro","gemini-3-flash"]')).toEqual([
      "gemini-3-flash",
      "gemini-3-pro",
    ]);
  });

  it("解析 JSON 对象数组（id / model 字段）", () => {
    const out = JSON.stringify([
      { id: "gemini-3-pro", name: "Gemini 3 Pro" },
      { model: "gemini-3-flash" },
    ]);
    expect(parseGeminiModels(out)).toEqual(["gemini-3-flash", "gemini-3-pro"]);
  });

  it("纯文本回退：跳过表头与标注", () => {
    const out = [
      "Available models:",
      "* gemini-3-pro",
      "gemini-3-flash (default)",
      "",
    ].join("\n");
    expect(parseGeminiModels(out)).toEqual(["gemini-3-flash", "gemini-3-pro"]);
  });

  it("空输出返回空数组", () => {
    expect(parseGeminiModels("\n")).toEqual([]);
  });
});

describe("mapGeminiRowToRuntime", () => {
  const ctx = { threadId: "t1", turnId: "u1" };

  it("init 行不产出事件", () => {
    expect(mapGeminiRowToRuntime({ type: "init" }, ctx)).toEqual([]);
  });

  it("message 文本映射为 message.delta", () => {
    expect(
      mapGeminiRowToRuntime({ type: "message", content: "你好" }, ctx),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "你好" }]);
  });

  it("message 内容块数组按 text 拼接", () => {
    expect(
      mapGeminiRowToRuntime(
        {
          type: "message",
          content: [
            { type: "text", text: "第一段" },
            { type: "text", text: "第二段" },
          ],
        },
        ctx,
      ),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "第一段第二段" }]);
  });

  it("tool_use 映射为 tool.invoked 并带 stepKey", () => {
    expect(
      mapGeminiRowToRuntime(
        { type: "tool_use", tool_id: "c1", tool_name: "run_shell_command", args: { command: "ls" } },
        ctx,
      ),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "run_shell_command",
        summary: "ls",
        input: "ls",
        stepKey: "gemini:c1",
      },
    ]);
  });

  it("tool_result 复用 started 摘要并透出输出", () => {
    const stats = newMapGeminiStats();
    mapGeminiRowToRuntime(
      { type: "tool_use", tool_id: "c1", tool_name: "run_shell_command", args: { command: "ls" } },
      ctx,
      stats,
    );
    expect(
      mapGeminiRowToRuntime({ type: "tool_result", tool_id: "c1", output: "file1\nfile2" }, ctx, stats),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "ToolResult",
        summary: "ls",
        output: "file1\nfile2",
        stepKey: "gemini:c1",
      },
    ]);
  });

  it("error 事件映射为 turn.failed GEMINI_ERROR", () => {
    expect(
      mapGeminiRowToRuntime({ type: "error", message: "quota exceeded" }, ctx),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "GEMINI_ERROR",
        messageZh: "quota exceeded",
      },
    ]);
  });

  it("result 正常状态收尾为 turn.completed", () => {
    expect(
      mapGeminiRowToRuntime({ type: "result", status: "ok" }, ctx),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "turn.completed" }]);
  });

  it("result 错误状态收尾为 turn.failed", () => {
    expect(
      mapGeminiRowToRuntime({ type: "result", status: "error", error_message: "boom" }, ctx),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "GEMINI_ERROR",
        messageZh: "boom",
      },
    ]);
  });

  it("未知类型计入 unhandledTypes", () => {
    const stats = newMapGeminiStats();
    expect(mapGeminiRowToRuntime({ type: "mystery" }, ctx, stats)).toEqual([]);
    expect(stats.unhandledTypes.mystery).toBe(1);
  });
});

describe("mapGeminiJsonlText", () => {
  it("逐行解析 NDJSON 并跳过非 JSON 行", () => {
    const text = [
      JSON.stringify({ type: "init" }),
      "[info] starting",
      JSON.stringify({ type: "message", content: "好的" }),
      JSON.stringify({ type: "result", status: "ok" }),
      "",
    ].join("\n");
    const events = mapGeminiJsonlText(text, { threadId: "t1", turnId: "u1" });
    expect(events.map((ev) => ev.type)).toEqual(["message.delta", "turn.completed"]);
  });
});
