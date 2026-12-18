import { describe, expect, it } from "vitest";
import {
  mapKiroJsonlText,
  mapKiroRowToRuntime,
  newMapKiroStats,
  parseKiroModels,
  parseKiroVersion,
  parseKiroWhoami,
} from "../src/parse.js";

describe("parseKiroVersion", () => {
  it("提取 kiro-cli 3.6.0 的版本号", () => {
    expect(parseKiroVersion("kiro-cli 3.6.0\n")).toBe("3.6.0");
  });

  it("裸版本号原样返回", () => {
    expect(parseKiroVersion("3.6.0\n")).toBe("3.6.0");
  });

  it("空输出返回 null", () => {
    expect(parseKiroVersion("\n")).toBeNull();
  });
});

describe("parseKiroWhoami", () => {
  it("JSON 对象视为已登录", () => {
    expect(parseKiroWhoami('{"sub":"abc","email":"u@example.com"}')).toBe(true);
  });

  it("account:null 视为未登录（whoami --format json 未登录输出）", () => {
    expect(parseKiroWhoami('{"account":null}')).toBe(false);
    expect(parseKiroWhoami('{"account":{"userId":"u"}}')).toBe(true);
  });

  it("Not logged in 视为未登录", () => {
    expect(parseKiroWhoami("Not logged in\n")).toBe(false);
  });

  it("其它文本返回 null", () => {
    expect(parseKiroWhoami("something else\n")).toBeNull();
  });
});

describe("parseKiroModels", () => {
  it("解析 JSON 字符串数组", () => {
    expect(parseKiroModels('["claude-sonnet-4.5","deepseek-3.2"]')).toEqual([
      "claude-sonnet-4.5",
      "deepseek-3.2",
    ]);
  });

  it("解析 JSON 对象数组（id / model 字段）", () => {
    const out = JSON.stringify([
      { id: "claude-opus-4.6", name: "Claude Opus 4.6" },
      { model: "deepseek-3.2" },
    ]);
    expect(parseKiroModels(out)).toEqual(["claude-opus-4.6", "deepseek-3.2"]);
  });

  it("纯文本回退：跳过表头与标注", () => {
    const out = [
      "Available models (* = default):",
      "* claude-sonnet-4.5",
      "deepseek-3.2",
      "codewhisperer-IDE (default)",
      "",
    ].join("\n");
    expect(parseKiroModels(out)).toEqual(["claude-sonnet-4.5", "codewhisperer-IDE", "deepseek-3.2"]);
  });

  it("空输出返回空数组", () => {
    expect(parseKiroModels("\n")).toEqual([]);
  });
});

describe("mapKiroRowToRuntime", () => {
  const ctx = { threadId: "t1", turnId: "u1" };

  it("runStarted 不产出事件", () => {
    expect(mapKiroRowToRuntime({ type: "runStarted", data: {} }, ctx)).toEqual([]);
  });

  it("agent_message_chunk 映射为 message.delta", () => {
    const row = {
      type: "sessionUpdate",
      data: {
        sessionId: "ses",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "好的" },
        },
      },
    };
    expect(mapKiroRowToRuntime(row, ctx)).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "好的" },
    ]);
  });

  it("content 数组按块拼接文本", () => {
    const row = {
      type: "sessionUpdate",
      data: {
        update: {
          sessionUpdate: "agent_message_chunk",
          content: [
            { type: "text", text: "第一段" },
            { type: "text", text: "第二段" },
          ],
        },
      },
    };
    expect(mapKiroRowToRuntime(row, ctx)).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "第一段第二段" },
    ]);
  });

  it("tool_call 映射为 tool.invoked 并带 stepKey", () => {
    const row = {
      type: "sessionUpdate",
      data: {
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "call-1",
          title: "execute_bash",
          kind: "execute",
          status: "in_progress",
          rawInput: { command: "ls" },
        },
      },
    };
    expect(mapKiroRowToRuntime(row, ctx)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "tool.invoked",
        toolName: "execute_bash",
        summary: "ls",
        input: "ls",
        stepKey: "kiro:call-1",
      },
    ]);
  });

  it("tool_call_update 失败状态标记 failed", () => {
    const row = {
      type: "sessionUpdate",
      data: {
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "call-1",
          title: "execute_bash",
          status: "failed",
        },
      },
    };
    const events = mapKiroRowToRuntime(row, ctx);
    expect(events[0]).toMatchObject({ type: "tool.invoked", failed: true });
  });

  it("runFinished 在无增量时补发 finalText 并收尾", () => {
    const stats = newMapKiroStats();
    expect(
      mapKiroRowToRuntime({ type: "runFinished", data: { finalText: "最终回答" } }, ctx, stats),
    ).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "最终回答" },
      { v: 1, threadId: "t1", turnId: "u1", type: "turn.completed" },
    ]);
  });

  it("已有 message.delta 时 runFinished 只收尾", () => {
    const stats = newMapKiroStats();
    mapKiroRowToRuntime(
      { type: "sessionUpdate", data: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } } },
      ctx,
      stats,
    );
    expect(
      mapKiroRowToRuntime({ type: "runFinished", data: { finalText: "hi" } }, ctx, stats),
    ).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "turn.completed" },
    ]);
  });

  it("runError stage=auth 归类 AUTH_REQUIRED", () => {
    const row = {
      type: "runError",
      data: {
        sessionId: null,
        stage: "auth",
        message: "Not logged in. Set the KIRO_API_KEY environment variable or run `kiro-cli login` first.",
      },
    };
    expect(mapKiroRowToRuntime(row, ctx)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "AUTH_REQUIRED",
        messageZh:
          "Not logged in. Set the KIRO_API_KEY environment variable or run `kiro-cli login` first.",
      },
    ]);
  });

  it("runError 非 auth 归类 KIRO_ERROR", () => {
    const row = {
      type: "runError",
      data: { sessionId: "s", stage: "model", message: "ThrottlingException", errorType: "ThrottlingException" },
    };
    expect(mapKiroRowToRuntime(row, ctx)).toEqual([
      {
        v: 1,
        threadId: "t1",
        turnId: "u1",
        type: "turn.failed",
        code: "KIRO_ERROR",
        messageZh: "ThrottlingException",
      },
    ]);
  });

  it("未知类型计入 unhandledTypes", () => {
    const stats = newMapKiroStats();
    expect(mapKiroRowToRuntime({ type: "mystery" }, ctx, stats)).toEqual([]);
    expect(stats.unhandledTypes.mystery).toBe(1);
  });

  it("未识别的 sessionUpdate 也计入 unhandledTypes", () => {
    const stats = newMapKiroStats();
    expect(
      mapKiroRowToRuntime(
        { type: "sessionUpdate", data: { update: { sessionUpdate: "usage_update" } } },
        ctx,
        stats,
      ),
    ).toEqual([]);
    expect(stats.unhandledTypes["sessionUpdate:usage_update"]).toBe(1);
  });
});

describe("mapKiroJsonlText", () => {
  it("逐行解析 NDJSON 并跳过非 JSON 行", () => {
    const text = [
      JSON.stringify({ type: "runStarted", data: { sessionId: "s" } }),
      "[warn] always-on steering is too large: ...",
      JSON.stringify({
        type: "sessionUpdate",
        data: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "好的" } } },
      }),
      JSON.stringify({ type: "runFinished", data: { sessionId: "s", finalText: "好的" } }),
      "",
    ].join("\n");
    const stats = newMapKiroStats();
    const events = mapKiroJsonlText(text, { threadId: "t1", turnId: "u1" }, stats);
    expect(events.map((ev) => ev.type)).toEqual(["message.delta", "turn.completed"]);
  });
});
