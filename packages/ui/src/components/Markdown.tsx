import type { ReactNode } from "react";

/**
 * 轻量 Markdown → React 渲染器（不依赖第三方库、不使用 dangerouslySetInnerHTML）。
 *
 * 覆盖 Agent 回复里常见语法：围栏代码块（含 ASCII 图）、# 标题、
 * GFM 表格、无序/有序列表、引用、分隔线；行内：`代码`、**粗体**、
 * *斜体*、~~删除线~~、[链接](http…)。未覆盖的语法按纯文本呈现。
 */

export interface InlineToken {
  kind: "text" | "code" | "bold" | "italic" | "strike" | "link";
  text: string;
  href?: string;
}

const INLINE_RE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(~~[^~\n]+~~)|(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g;

/** 解析行内语法。 */
export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE_RE)) {
    const idx = match.index ?? 0;
    if (idx > last) tokens.push({ kind: "text", text: text.slice(last, idx) });
    const raw = match[0];
    if (raw.startsWith("`")) {
      tokens.push({ kind: "code", text: raw.slice(1, -1) });
    } else if (raw.startsWith("**")) {
      tokens.push({ kind: "bold", text: raw.slice(2, -2) });
    } else if (raw.startsWith("~~")) {
      tokens.push({ kind: "strike", text: raw.slice(2, -2) });
    } else if (raw.startsWith("*")) {
      tokens.push({ kind: "italic", text: raw.slice(1, -1) });
    } else {
      const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(raw);
      if (link) {
        tokens.push({ kind: "link", text: link[1] ?? "", href: link[2] });
      } else {
        tokens.push({ kind: "text", text: raw });
      }
    }
    last = idx + raw.length;
  }
  if (last < text.length) tokens.push({ kind: "text", text: text.slice(last) });
  return tokens;
}

export type Block =
  | { kind: "p"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "hr" };

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}.*\|.*$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("\\|")
    .join("\u0000")
    .split("|")
    // eslint-disable-next-line no-control-regex -- 有意匹配哨兵字符
    .map((cell) => cell.trim().replace(/\u0000/g, "|"));
}

/** 把整段 markdown 文本切块（块级解析）。 */
export function parseMarkdownBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  let para: string[] = [];

  const flushPara = (): void => {
    if (para.length > 0) {
      blocks.push({ kind: "p", text: para.join("\n") });
      para = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";

    // 围栏代码块
    const fence = /^\s*(`{3,}|~{3,})\s*(\S*)\s*$/.exec(line);
    if (fence) {
      flushPara();
      const marker = fence[1] ?? "```";
      const closeRe = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`);
      const lang = fence[2] ?? "";
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i] ?? "")) {
        body.push(lines[i] ?? "");
        i += 1;
      }
      i += 1; // 跳过闭合围栏（缺失时由 while 退出）
      blocks.push({ kind: "code", lang, text: body.join("\n") });
      continue;
    }

    // 标题
    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushPara();
      blocks.push({
        kind: "heading",
        level: heading[1]?.length ?? 1,
        text: heading[2] ?? "",
      });
      i += 1;
      continue;
    }

    // 表格：当前行是 |...| 且下一行是分隔行
    if (
      TABLE_ROW_RE.test(line) &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1] ?? "")
    ) {
      flushPara();
      const header = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW_RE.test(lines[i] ?? "")) {
        rows.push(splitTableRow(lines[i] ?? ""));
        i += 1;
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }

    // 分隔线
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line) && para.length === 0) {
      blocks.push({ kind: "hr" });
      i += 1;
      continue;
    }

    // 列表（连续行聚合成一项，支持多行内容）
    const listItem = LIST_RE.exec(line);
    if (listItem) {
      flushPara();
      const ordered = /\d/.test(listItem[2] ?? "");
      const indent = listItem[1]?.length ?? 0;
      const items: string[] = [];
      let current = listItem[3] ?? "";
      i += 1;
      while (i < lines.length) {
        const next = lines[i] ?? "";
        const m = LIST_RE.exec(next);
        if (m && /\d/.test(m[2] ?? "") === ordered) {
          items.push(current);
          current = m[3] ?? "";
          i += 1;
        } else if (
          next.trim() !== "" &&
          !HEADING_RE.test(next) &&
          !/^\s*(`{3,}|~{3,})/.test(next) &&
          (next.length - next.trimStart().length) > indent
        ) {
          // 缩进续行并入当前项
          current += `\n${next.trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      items.push(current);
      blocks.push({ kind: "list", ordered, items: items.filter((t) => t !== "") });
      continue;
    }

    // 引用
    if (/^\s*>\s?/.test(line)) {
      flushPara();
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? "")) {
        quote.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "quote", text: quote.join("\n") });
      continue;
    }

    // 空行 → 结束当前段落
    if (line.trim() === "") {
      flushPara();
      i += 1;
      continue;
    }

    para.push(line);
    i += 1;
  }
  flushPara();
  return blocks;
}

function renderInlineNodes(text: string, keyBase: string): ReactNode[] {
  return parseInline(text).map((token, idx) => {
    const key = `${keyBase}-${idx}`;
    switch (token.kind) {
      case "code":
        return <code key={key} className="inline-code">{token.text}</code>;
      case "bold":
        return <strong key={key}>{token.text}</strong>;
      case "italic":
        return <em key={key}>{token.text}</em>;
      case "strike":
        return <del key={key}>{token.text}</del>;
      case "link":
        return (
          <a key={key} href={token.href} target="_blank" rel="noreferrer noopener">
            {token.text}
          </a>
        );
      default:
        return <span key={key}>{token.text}</span>;
    }
  });
}

export function Markdown({ text }: { text: string }) {
  const blocks = parseMarkdownBlocks(text);
  return (
    <div className="md">
      {blocks.map((block, idx) => {
        const key = `b${idx}`;
        switch (block.kind) {
          case "heading": {
            const Tag = `h${Math.min(block.level, 4)}` as "h1" | "h2" | "h3" | "h4";
            return <Tag key={key}>{renderInlineNodes(block.text, key)}</Tag>;
          }
          case "code":
            return (
              <pre key={key}>
                <code>{block.text}</code>
              </pre>
            );
          case "table":
            return (
              <div key={key} className="md-table-wrap">
                <table>
                  <thead>
                    <tr>
                      {block.header.map((cell, ci) => (
                        <th key={ci}>{renderInlineNodes(cell, `${key}h${ci}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td key={ci}>{renderInlineNodes(cell, `${key}r${ri}c${ci}`)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "list": {
            const items = block.items.map((item, li) => (
              <li key={li}>
                {item.split("\n").map((seg, si) => (
                  <span key={si}>
                    {si > 0 && <br />}
                    {renderInlineNodes(seg, `${key}i${li}s${si}`)}
                  </span>
                ))}
              </li>
            ));
            return block.ordered ? (
              <ol key={key}>{items}</ol>
            ) : (
              <ul key={key}>{items}</ul>
            );
          }
          case "quote":
            return <blockquote key={key}>{renderInlineNodes(block.text, key)}</blockquote>;
          case "hr":
            return <hr key={key} />;
          default:
            return (
              <p key={key}>
                {block.text.split("\n").map((seg, si) => (
                  <span key={si}>
                    {si > 0 && <br />}
                    {renderInlineNodes(seg, `${key}s${si}`)}
                  </span>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
