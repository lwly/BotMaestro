import { describe, expect, it } from "vitest";
import {
  mapQoderJsonlText,
  mapQoderRowToRuntime,
  newMapQoderStats,
  parseQoderModels,
  parseQoderStatus,
  parseQoderVersion,
} from "../src/parse.js";

describe("parseQoderVersion", () => {
  it("提取 qoder 1.2.0 的版本号", () => {
    expect(parseQoderVersion("qoder 1.2.0\n")).toBe("1.2.0");
  });

  it("裸版本号原样返回", () => {
    expect(parseQoderVersion("1.2.0\n")).toBe("1.2.0");
  });

  it("空输出返回 null", () => {
    expect(parseQoderVersion("\n")).toBeNull();
  });
});

describe("parseQoderStatus", () => {
  it("JSON 对象视为已登录", () => {
    expect(parseQoderStatus('{"account_type":"personal"}')).toBe(true);
  });

  it("authenticated:false 视为未登录", () => {
    expect(parseQoderStatus('{"authenticated":false}')).toBe(false);
    expect(parseQoderStatus('{"status":"unauthenticated"}')).toBe(false);
  });

  it("unauthenticated 文本视为未登录", () => {
    expect(parseQoderStatus("unauthenticated: please run `qoder /login`\n")).toBe(false);
  });

  it("其它文本返回 null", () => {
    expect(parseQoderStatus("something else\n")).toBeNull();
  });
});

describe("parseQoderModels", () => {
  it("解析 JSON 字符串数组", () => {
    expect(parseQoderModels('["qoder-coder","qoder-lite"]')).toEqual([
      "qoder-coder",
      "qoder-lite",
    ]);
  });

  it("解析 JSON 对象数组（id / model 字段）", () => {
    const out = JSON.stringify([
      { id: "qoder-coder", name: "Qoder Coder" },
      { model: "qoder-lite" },
    ]);
    expect(parseQoderModels(out)).toEqual(["qoder-coder", "qoder-lite"]);
  });

  it("纯文本回退：跳过表头与标注", () => {
    const out = [
      "Available models:",
      "* qoder-coder",
      "qoder-lite (default)",
      "",
    ].join("\n");
    expect(parseQoderModels(out)).toEqual(["qoder-coder", "qoder-lite"]);
  });

  it("空输出返回空数组", () => {
    expect(parseQoderModels("\n")).toEqual([]);
  });
});

describe("mapQoderRowToRuntime", () => {
  const ctx = { threadId: "t1", turnId: "u1" };

  it("system 行不产出事件", () => {
    expect(mapQoderRowToRuntime({ type: "system", subtype: "init" }, ctx)).toEqual([]);
  });

  it("assistant 文本块映射为 message.delta", () => {
    const row = {
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: "好的" }] },
    };
    expect(mapQoderRowToRuntime(row, ctx)).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "好的" },
    ]);
  });

  it("assistant tool_use 块映射为 tool.invoked 并带 stepKey", () => {
    const row = {
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "c1", name: "bash", input: { command: "ls" } },
        ],
      },
    };
    expect(mapQoderRowToRuntime(row, ctx)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "bash",
        summary: "ls",
        input: "ls",
        stepKey: "qoder:c1",
      },
    ]);
  });

  it("user tool_result 行更新对应步骤输出", () => {
    const stats = newMapQoderStats();
    mapQoderRowToRuntime(
      {
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "c1", name: "bash", input: { command: "ls" } }],
        },
      },
      ctx,
      stats,
    );
    const row = {
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "c1", content: "file1\nfile2" },
        ],
      },
    };
    expect(mapQoderRowToRuntime(row, ctx, stats)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "ToolResult",
        summary: "ls",
        output: "file1\nfile2",
        stepKey: "qoder:c1",
      },
    ]);
  });

  it("result success 收尾为 turn.completed", () => {
    expect(
      mapQoderRowToRuntime({ type: "result", subtype: "success", result: "done" }, ctx),
    ).toEqual([{ v: 1, threadId: "t1", turnId: "u1", type: "turn.completed" }]);
  });

  it("result is_error 收尾为 turn.failed QODER_ERROR", () => {
    expect(
      mapQoderRowToRuntime(
        { type: "result", subtype: "error_during_execution", is_error: true, error: "boom" },
        ctx,
      ),
    ).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "QODER_ERROR",
        messageZh: "boom",
      },
    ]);
  });

  it("未知类型计入 unhandledTypes", () => {
    const stats = newMapQoderStats();
    expect(mapQoderRowToRuntime({ type: "mystery" }, ctx, stats)).toEqual([]);
    expect(stats.unhandledTypes.mystery).toBe(1);
  });
});

describe("mapQoderJsonlText", () => {
  it("逐行解析 NDJSON 并跳过非 JSON 行", () => {
    const text = [
      JSON.stringify({ type: "system", subtype: "init" }),
      "[warn] something",
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "好的" }] },
      }),
      JSON.stringify({ type: "result", subtype: "success", result: "好的" }),
      "",
    ].join("\n");
    const events = mapQoderJsonlText(text, { threadId: "t1", turnId: "u1" });
    expect(events.map((ev) => ev.type)).toEqual(["message.delta", "turn.completed"]);
  });
});
