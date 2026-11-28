import { describe, expect, it } from "vitest";
import {
  dshReasonFailure,
  dshReasonSucceeded,
  dshToolSummary,
  mapDshRowToRuntime,
  parseDshVersion,
} from "../src/parse-dsh.js";

const ctx = { threadId: "t1", turnId: "u1", botId: "b1" };

describe("mapDshRowToRuntime", () => {
  it("text 事件映射为 message.delta", () => {
    const events = mapDshRowToRuntime(
      { type: "text", text: "你好" },
      ctx,
    );
    expect(events).toEqual([
      { v: 1, threadId: "t1", turnId: "u1", type: "message.delta", delta: "你好" },
    ]);
  });

  it("session / status / thinking 不产生事件", () => {
    const rows = [
      { type: "session", sessionId: "s1", cwd: "/tmp" },
      { type: "status", phase: "turn_start", turn: 1 },
      { type: "status", phase: "step_start", turn: 1, step: 1 },
      { type: "status", phase: "step_end", turn: 1, step: 1 },
      { type: "thinking", text: "思考中" },
      { type: "final", text: "答案" },
    ];
    for (const row of rows) {
      expect(mapDshRowToRuntime(row, ctx)).toEqual([]);
    }
  });

  it("tool_call 映射为 tool.invoked，stepKey 取 callId", () => {
    const events = mapDshRowToRuntime(
      {
        type: "tool_call",
        callId: "call-1",
        tool: "bash",
        input: { command: "ls -la" },
      },
      ctx,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "tool.invoked",
      toolName: "bash",
      summary: "ls -la",
      input: '{"command":"ls -la"}',
      stepKey: "call-1",
    });
  });

  it("tool_result 更新同一 stepKey 并携带输出与失败标记", () => {
    const events = mapDshRowToRuntime(
      {
        type: "tool_result",
        callId: "call-1",
        tool: "bash",
        status: "error",
        result: "command not found",
      },
      ctx,
    );
    expect(events[0]).toMatchObject({
      type: "tool.invoked",
      toolName: "bash",
      stepKey: "call-1",
      output: "command not found",
      failed: true,
    });
  });

  it("未知类型记入 unhandled 统计", () => {
    const stats = { unhandledTypes: {} as Record<string, number> };
    mapDshRowToRuntime({ type: "future_event" }, ctx, stats);
    expect(stats.unhandledTypes.future_event).toBe(1);
  });
});

describe("dshToolSummary", () => {
  it("bash 类取 command", () => {
    expect(dshToolSummary("bash", { command: "git status" })).toBe("git status");
  });

  it("无 command 的对象压缩为 JSON 并截断", () => {
    const long = "x".repeat(200);
    const summary = dshToolSummary("fs.write", { path: long });
    expect(summary.length).toBe(120);
    expect(summary.endsWith("...")).toBe(true);
  });

  it("空输入回退为工具名", () => {
    expect(dshToolSummary("todo", {})).toBe("todo");
  });
});

describe("dshReason", () => {
  it("completed 为成功终态", () => {
    expect(dshReasonSucceeded({ kind: "completed" })).toBe(true);
    expect(dshReasonSucceeded({ kind: "error" })).toBe(false);
  });

  it("error reason 提取消息与错误码", () => {
    const f = dshReasonFailure({
      kind: "error",
      error: { message: "no API key", code: "MISSING_CREDENTIAL" },
    });
    expect(f).toEqual({ code: "MISSING_CREDENTIAL", messageZh: "no API key" });
  });

  it("缺错误详情时退化为 kind 描述", () => {
    const f = dshReasonFailure({ kind: "disposed" });
    expect(f.code).toBe("DSH_TURN_FAILED");
    expect(f.messageZh).toContain("disposed");
  });
});

describe("parseDshVersion", () => {
  it("从混合输出中提取语义版本行（过滤 Electron stderr 噪音）", () => {
    const output = [
      "[1128/142600.656767:ERROR:electron/shell/app/node_main.cc:154] Node.js environment variables are disabled",
      "0.2.1-rc.5",
    ].join("\n");
    expect(parseDshVersion(output)).toBe("0.2.1-rc.5");
  });

  it("纯版本输出直接命中", () => {
    expect(parseDshVersion("1.0.0\n")).toBe("1.0.0");
  });

  it("无版本行时返回 null", () => {
    expect(parseDshVersion("some random output")).toBeNull();
  });
});
