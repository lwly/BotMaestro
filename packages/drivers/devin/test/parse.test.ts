import { describe, expect, it } from "vitest";
import {
  normalizeDevinPrintOutput,
  parseDevinAuthStatus,
  parseDevinModelsJson,
  parseDevinVersion,
} from "../src/parse.js";

describe("parseDevinVersion", () => {
  it("提取第一行版本输出", () => {
    expect(parseDevinVersion("devin 3000.17.16 (fd34b432f577)\n")).toBe(
      "devin 3000.17.16 (fd34b432f577)",
    );
  });

  it("空输出返回 null", () => {
    expect(parseDevinVersion("\n")).toBeNull();
  });
});

describe("parseDevinAuthStatus", () => {
  it("识别未登录", () => {
    expect(parseDevinAuthStatus("Not logged in.\nRun `devin auth login`")).toBe(false);
  });

  it("识别已登录", () => {
    expect(parseDevinAuthStatus("Logged in as dev@example.com")).toBe(true);
  });

  it("未知输出返回 null", () => {
    expect(parseDevinAuthStatus("something else")).toBeNull();
  });
});

describe("parseDevinModelsJson", () => {
  it("递归收集 model_uid 并去重排序", () => {
    const body = JSON.stringify({
      families: [
        {
          family_uid: "swe",
          models: [
            { model_uid: "swe-1-6-fast", label: "SWE Fast" },
            { model_uid: "gpt-5.2", label: "GPT" },
          ],
        },
        { models: [{ model_uid: "swe-1-6-fast" }] },
      ],
    });
    expect(parseDevinModelsJson(body)).toEqual(["gpt-5.2", "swe-1-6-fast"]);
  });

  it("兼容数组输出与 uid 字段", () => {
    expect(
      parseDevinModelsJson(
        JSON.stringify([{ uid: "opus-4-5", label: "Opus" }, "not-a-model"]),
      ),
    ).toEqual(["opus-4-5"]);
  });

  it("非 JSON 返回空列表", () => {
    expect(parseDevinModelsJson("Error: Not logged in")).toEqual([]);
  });
});

describe("normalizeDevinPrintOutput", () => {
  it("清理 ANSI 与首尾空白", () => {
    expect(normalizeDevinPrintOutput("\x1b[32m 你好 \x1b[0m\x1b[?2004l\n")).toBe("你好");
  });
});
