import { describe, expect, it } from "vitest";
import {
  mapGrokJsonlText,
  mapGrokRowToRuntime,
  newMapGrokStats,
  parseGrokModels,
  parseGrokVersion,
} from "../src/parse.js";

describe("parseGrokVersion", () => {
  it("提取 grok 2.3.1 的版本号", () => {
    expect(parseGrokVersion("grok 2.3.1\n")).toBe("2.3.1");
  });

  it("裸版本号原样返回", () => {
    expect(parseGrokVersion("2.3.1\n")).toBe("2.3.1");
  });

  it("空输出返回 null", () => {
    expect(parseGrokVersion("\n")).toBeNull();
  });
});

describe("parseGrokModels", () => {
  it("解析 JSON 字符串数组", () => {
    expect(parseGrokModels('["grok-4","grok-code-fast-1"]')).toEqual([
      "grok-4",
      "grok-code-fast-1",
    ]);
  });

  it("解析 JSON 对象数组（id / model 字段）", () => {
    const out = JSON.stringify([
      { id: "grok-4", name: "Grok 4" },
      { model: "grok-code-fast-1" },
    ]);
    expect(parseGrokModels(out)).toEqual(["grok-4", "grok-code-fast-1"]);
  });

  it("纯文本回退：跳过表头与标注", () => {
    const out = [
      "Available models:",
      "* grok-4",
      "grok-code-fast-1 (default)",
      "",
    ].join("\n");
    expect(parseGrokModels(out)).toEqual(["grok-4", "grok-code-fast-1"]);
  });

  it("空输出返回空数组", () => {
    expect(parseGrokModels("\n")).toEqual([]);
  });
});

describe("mapGrokRowToRuntime", () => {
  const ctx = { threadId: "t1", turnId: "u1" };

  it("text 事件映射为 message.delta", () => {
    expect(
      mapGrokRowToRuntime({ type: "text", text: "你好" }, ctx),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "你好" }]);
  });

  it("data.text 布局也能取到增量", () => {
    expect(
      mapGrokRowToRuntime({ type: "text", data: { text: "好的" } }, ctx),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "好的" }]);
  });

  it("thought 事件不产出内容", () => {
    expect(mapGrokRowToRuntime({ type: "thought", text: "思考中" }, ctx)).toEqual([]);
  });

  it("tool_use 映射为 tool.invoked 并带 stepKey", () => {
    expect(
      mapGrokRowToRuntime(
        { type: "tool_use", id: "c1", toolName: "shell", input: { command: "ls" } },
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
        stepKey: "grok:c1",
      },
    ]);
  });

  it("tool_result 复用 started 摘要并透出输出", () => {
    const stats = newMapGrokStats();
    mapGrokRowToRuntime(
      { type: "tool_use", id: "c1", toolName: "shell", input: { command: "ls" } },
      ctx,
      stats,
    );
    expect(
      mapGrokRowToRuntime(
        { type: "tool_result", id: "c1", output: "file1\nfile2" },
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
        stepKey: "grok:c1",
      },
    ]);
  });

  it("error 事件映射为 turn.failed GROK_ERROR", () => {
    expect(
      mapGrokRowToRuntime({ type: "error", message: "rate limited" }, ctx),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "GROK_ERROR",
        messageZh: "rate limited",
      },
    ]);
  });

  it("result 收尾为 turn.completed", () => {
    expect(mapGrokRowToRuntime({ type: "result" }, ctx)).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "turn.completed" },
    ]);
  });

  it("未知类型计入 unhandledTypes", () => {
    const stats = newMapGrokStats();
    expect(mapGrokRowToRuntime({ type: "mystery" }, ctx, stats)).toEqual([]);
    expect(stats.unhandledTypes.mystery).toBe(1);
  });
});

describe("mapGrokJsonlText", () => {
  it("逐行解析 NDJSON 并跳过非 JSON 行", () => {
    const text = [
      JSON.stringify({ type: "text", text: "好的" }),
      "[info] session saved",
      JSON.stringify({ type: "result" }),
      "",
    ].join("\n");
    const events = mapGrokJsonlText(text, { threadId: "t1", turnId: "u1" });
    expect(events.map((ev) => ev.type)).toEqual(["message.delta", "turn.completed"]);
  });
});
