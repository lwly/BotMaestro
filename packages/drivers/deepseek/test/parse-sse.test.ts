import { describe, expect, it } from "vitest";
import {
  extractSseDataEvents,
  extractApiErrorMessage,
  mapChunkToDeltas,
  mapDeepSeekHttpError,
  parseDeepSeekModels,
} from "../src/parse-sse.js";

describe("extractSseDataEvents", () => {
  it("切分完整事件并保留残余缓冲", () => {
    const buffer =
      'data: {"a":1}\n\ndata: [DONE]\n\ndata: {"b":2}';
    const { events, rest } = extractSseDataEvents(buffer);
    expect(events).toEqual(['{"a":1}', "[DONE]"]);
    expect(rest).toBe('data: {"b":2}');
  });

  it("兼容 \\r\\n 行结尾", () => {
    const { events } = extractSseDataEvents(
      'data: {"a":1}\r\n\r\ndata: [DONE]\r\n\r\n',
    );
    expect(events).toEqual(['{"a":1}', "[DONE]"]);
  });

  it("忽略非 data 行（注释 / event 行）", () => {
    const { events } = extractSseDataEvents(
      ': keep-alive\n\nevent: message\ndata: {"a":1}\n\n',
    );
    expect(events).toEqual(['{"a":1}']);
  });
});

describe("mapChunkToDeltas", () => {
  it("提取 choices[0].delta.content", () => {
    expect(
      mapChunkToDeltas({
        choices: [{ delta: { content: "你好" }, finish_reason: null }],
      }),
    ).toEqual(["你好"]);
  });

  it("空 content / reasoning_content / 无 choices 均返回空", () => {
    expect(mapChunkToDeltas({ choices: [{ delta: { content: "" } }] })).toEqual(
      [],
    );
    expect(
      mapChunkToDeltas({ choices: [{ delta: { reasoning_content: "思考" } }] }),
    ).toEqual([]);
    expect(mapChunkToDeltas({ choices: [] })).toEqual([]);
    expect(mapChunkToDeltas(null)).toEqual([]);
  });
});

describe("mapDeepSeekHttpError", () => {
  it("401 → AUTH_REQUIRED 中文提示", () => {
    const f = mapDeepSeekHttpError(401, "");
    expect(f.code).toBe("AUTH_REQUIRED");
    expect(f.messageZh).toContain("API Key");
  });

  it("402 → 余额不足；429 → 限流；5xx → 服务不可用", () => {
    expect(mapDeepSeekHttpError(402, "").code).toBe("INSUFFICIENT_BALANCE");
    expect(mapDeepSeekHttpError(429, "").code).toBe("RATE_LIMITED");
    expect(mapDeepSeekHttpError(503, "").code).toBe("ENGINE_BUSY");
  });

  it("透出 API 错误消息", () => {
    const body = JSON.stringify({
      error: { message: "Invalid API key", type: "invalid_request_error" },
    });
    const f = mapDeepSeekHttpError(401, body);
    expect(f.messageZh).toContain("Invalid API key");
  });

  it("未知 4xx → HTTP_<status>", () => {
    expect(mapDeepSeekHttpError(418, "").code).toBe("HTTP_418");
  });
});

describe("extractApiErrorMessage", () => {
  it("解析 error.message；非 JSON 返回 null", () => {
    expect(
      extractApiErrorMessage('{"error":{"message":"boom"}}'),
    ).toBe("boom");
    expect(extractApiErrorMessage("<html>502</html>")).toBeNull();
  });
});

describe("parseDeepSeekModels", () => {
  it("提取模型 id 列表", () => {
    expect(
      parseDeepSeekModels({
        object: "list",
        data: [{ id: "deepseek-chat" }, { id: "deepseek-reasoner" }],
      }),
    ).toEqual(["deepseek-chat", "deepseek-reasoner"]);
  });

  it("畸形响应返回空数组", () => {
    expect(parseDeepSeekModels({})).toEqual([]);
    expect(parseDeepSeekModels(null)).toEqual([]);
  });
});
