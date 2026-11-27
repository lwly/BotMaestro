import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdownBlocks } from "../src/components/Markdown.js";

describe("parseInline", () => {
  it("extracts inline code, bold, italic, strike and links", () => {
    const tokens = parseInline("`x=1` 是 **代码**、*斜体*、~~删除~~ 和 [首页](https://a.dev)");
    expect(tokens.map((t) => t.kind)).toEqual([
      "code",
      "text",
      "bold",
      "text",
      "italic",
      "text",
      "strike",
      "text",
      "link",
    ]);
    expect(tokens[0]).toEqual({ kind: "code", text: "x=1" });
    expect(tokens.at(-1)).toEqual({ kind: "link", text: "首页", href: "https://a.dev" });
  });

  it("keeps plain text as single token", () => {
    expect(parseInline("没有语法")).toEqual([{ kind: "text", text: "没有语法" }]);
  });

  it("does not treat javascript: links as links", () => {
    expect(parseInline("[x](javascript:alert(1))")).toEqual([
      { kind: "text", text: "[x](javascript:alert(1))" },
    ]);
  });
});

describe("parseMarkdownBlocks", () => {
  it("parses headings and paragraphs", () => {
    const blocks = parseMarkdownBlocks("## 产品与架构\n\n正文一段。");
    expect(blocks).toEqual([
      { kind: "heading", level: 2, text: "产品与架构" },
      { kind: "p", text: "正文一段。" },
    ]);
  });

  it("parses fenced code blocks preserving ASCII art and swallows table-ish lines", () => {
    const src = "```\nWeb/CLI ──REST──▶ FastAPI\n  ▲           │\nacp-adapter ──┘\n```";
    const blocks = parseMarkdownBlocks(src);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: "code",
      lang: "",
      text: "Web/CLI ──REST──▶ FastAPI\n  ▲           │\nacp-adapter ──┘",
    });
  });

  it("parses GFM tables", () => {
    const blocks = parseMarkdownBlocks("| 路径 | 职责 |\n|---|---|\n| apps/server | 服务端 |");
    expect(blocks[0]).toMatchObject({
      kind: "table",
      header: ["路径", "职责"],
      rows: [["apps/server", "服务端"]],
    });
  });

  it("parses ordered and unordered lists", () => {
    const blocks = parseMarkdownBlocks("- 甲\n- 乙\n\n1. 一\n2. 二");
    expect(blocks).toEqual([
      { kind: "list", ordered: false, items: ["甲", "乙"] },
      { kind: "list", ordered: true, items: ["一", "二"] },
    ]);
  });

  it("does not treat table separator as hr inside text", () => {
    // |---|---| 出现在段落中间时不应被切成表格或 hr
    const blocks = parseMarkdownBlocks("|---|---|");
    expect(blocks[0]?.kind).toBe("p");
  });

  it("handles unclosed fence during streaming", () => {
    const blocks = parseMarkdownBlocks("```bash\necho hi");
    expect(blocks[0]).toMatchObject({ kind: "code", lang: "bash", text: "echo hi" });
  });
});
