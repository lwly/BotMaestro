/** 自动会话标题最大字数（按字符计，emoji 等代理对不拆半）。 */
export const SESSION_TITLE_MAX = 24;

/**
 * 首句摘要：去掉代码块与 Markdown 记号，取首个非空行的第一句，
 * 截断到 SESSION_TITLE_MAX 字；无可用文字（纯图片/纯代码）返回 null。
 */
export function titleFromMessage(text: string, max = SESSION_TITLE_MAX): string | null {
  const line = text
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[`*_~#>]|!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  const sentence =
    (line.split(/[。！？!?；;]/)[0] ?? "").replace(/[，,：:、.\s]+$/, "").trim() || line;
  const chars = Array.from(sentence);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : sentence;
}
