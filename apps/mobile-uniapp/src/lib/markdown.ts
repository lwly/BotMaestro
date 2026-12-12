/**
 * 轻量 Markdown → HTML 转换（替代 react-native-markdown-display）。
 * 覆盖聊天场景常用语法：标题/粗体/斜体/行内代码/围栏代码块/链接/列表/分段。
 * 输出交给 <rich-text :nodes="html"> 渲染（App/H5 均支持）。
 */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 行内语法：代码 → 粗体 → 斜体 → 链接（代码先转义占位，避免二次处理）。 */
function inline(s: string): string {
  const codes: string[] = [];
  let out = s.replace(/`([^`]+)`/g, (_m, code: string) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = escapeHtml(out);
  // 链接 [text](url)
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" style="color:#2563eb;text-decoration:none;">$1</a>',
  );
  // 粗体 / 斜体
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  // 还原行内代码（已转义）
  // eslint-disable-next-line no-control-regex -- 有意匹配控制字符
  out = out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => {
    const code = codes[Number(i)] ?? "";
    return `<code style="background:rgba(127,127,127,0.15);padding:1px 4px;border-radius:4px;font-size:13px;">${escapeHtml(code)}</code>`;
  });
  return out;
}

/** textColor 跟着当前皮肤走，避免浅色气泡上仍是浅字。 */
export function mdToHtml(md: string, textColor = "#1c1e24"): string {
  const lines = md.split("\n");
  const html: string[] = [];
  let inCode = false;
  let codeBuf: string[] = [];
  let listMode: "ul" | "ol" | null = null;
  let paraBuf: string[] = [];

  const closeList = (): void => {
    if (listMode) {
      html.push(`</${listMode}>`);
      listMode = null;
    }
  };
  const flushPara = (): void => {
    if (paraBuf.length > 0) {
      html.push(
        `<p style="margin:0 0 6px 0;color:${textColor};">${inline(paraBuf.join("\n"))}</p>`,
      );
      paraBuf = [];
    }
  };

  for (const raw of lines) {
    const fence = raw.match(/^```\s*\w*\s*$/);
    if (fence) {
      if (inCode) {
        html.push(
          `<pre style="background:rgba(127,127,127,0.12);padding:8px;border-radius:8px;overflow-x:auto;margin:6px 0;color:${textColor};"><code style="font-size:13px;">${escapeHtml(codeBuf.join("\n"))}</code></pre>`,
        );
        codeBuf = [];
        inCode = false;
      } else {
        flushPara();
        closeList();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(raw);
      continue;
    }
    const heading = raw.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      flushPara();
      closeList();
      const level = heading[1].length;
      const size = 18 - (level - 1) * 2;
      html.push(
        `<h${level} style="font-size:${size}px;font-weight:700;margin:8px 0 4px 0;color:${textColor};">${inline(heading[2])}</h${level}>`,
      );
      continue;
    }
    const ul = raw.match(/^\s*[-*]\s+(.*)$/);
    if (ul) {
      flushPara();
      if (listMode !== "ul") {
        closeList();
        html.push('<ul style="margin:4px 0;padding-left:18px;">');
        listMode = "ul";
      }
      html.push(`<li style="margin:2px 0;color:${textColor};">${inline(ul[1])}</li>`);
      continue;
    }
    const ol = raw.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ol) {
      flushPara();
      if (listMode !== "ol") {
        closeList();
        html.push('<ol style="margin:4px 0;padding-left:18px;">');
        listMode = "ol";
      }
      html.push(`<li style="margin:2px 0;color:${textColor};">${inline(ol[1])}</li>`);
      continue;
    }
    if (raw.trim() === "") {
      flushPara();
      closeList();
      continue;
    }
    paraBuf.push(raw);
  }
  if (inCode) {
    html.push(
      `<pre style="background:rgba(127,127,127,0.12);padding:8px;border-radius:8px;overflow-x:auto;margin:6px 0;color:${textColor};"><code style="font-size:13px;">${escapeHtml(codeBuf.join("\n"))}</code></pre>`,
    );
  }
  flushPara();
  closeList();
  return html.join("");
}
