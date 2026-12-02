import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SkillRecord } from "@botmaestro/protocol";

export const SKILL_BODY_CAP = 12_000;
export const SKILL_TOTAL_CAP = 32_000;

export interface ParsedSkill {
  name: string;
  description: string;
  body: string;
}

/** 只解析 SKILL.md 开头的 YAML frontmatter，不引入 YAML 库。 */
export function parseSkillMarkdown(raw: string): ParsedSkill | null {
  const text = raw.replace(/^\uFEFF/, "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const name = frontmatterValue(match[1] ?? "", "name");
  if (!name) return null;
  return {
    name,
    description: frontmatterValue(match[1] ?? "", "description"),
    body: (match[2] ?? "").trim(),
  };
}

export function renderSkillPrompt(
  skills: Array<ParsedSkill & { filePath: string }>,
): string {
  if (skills.length === 0) return "";
  const parts = [
    "## 已启用技能",
    "任务匹配某条技能的说明时，按该技能正文执行。正文被截断时，可读后面的绝对路径补全。",
  ];
  let used = parts.join("\n\n").length;
  for (const skill of skills) {
    const overBody = skill.body.length > SKILL_BODY_CAP;
    const body = overBody ? skill.body.slice(0, SKILL_BODY_CAP) : skill.body;
    const note = overBody
      ? `（正文已截断，完整文件：${skill.filePath}）`
      : `路径：${skill.filePath}`;
    const block = [heading(skill), body, note].filter(Boolean).join("\n\n");
    if (used + 2 + block.length > SKILL_TOTAL_CAP) {
      const stub = [
        heading(skill),
        `（正文超出合计上限，完整文件：${skill.filePath}）`,
      ].join("\n\n");
      if (used + 2 + stub.length > SKILL_TOTAL_CAP) break;
      parts.push(stub);
      break;
    }
    parts.push(block);
    used += 2 + block.length;
  }
  return parts.join("\n\n");
}

function heading(skill: ParsedSkill): string {
  return skill.description
    ? `### ${skill.name}\n\n${skill.description}`
    : `### ${skill.name}`;
}

/** 读不到或没有 name 的技能跳过。 */
export function loadSkillBodies(
  records: SkillRecord[],
): Array<ParsedSkill & { filePath: string }> {
  const loaded: Array<ParsedSkill & { filePath: string }> = [];
  for (const record of records) {
    const filePath = join(record.path, "SKILL.md");
    let raw: string;
    try {
      raw = readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    const parsed = parseSkillMarkdown(raw);
    if (!parsed) continue;
    loaded.push({ ...parsed, filePath });
  }
  return loaded;
}

function frontmatterValue(frontmatter: string, key: string): string {
  const lines = frontmatter.split(/\r?\n/);
  const index = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (index < 0) return "";
  const raw = lines[index]?.slice(key.length + 1).trim() ?? "";
  const folded = raw === ">" || raw === "|" || raw === "";
  if (!folded) return unquote(raw);
  const rest: string[] = [];
  for (const line of lines.slice(index + 1)) {
    if (/^\s+\S/.test(line) || line.trim() === "") {
      if (line.trim() === "" && rest.length === 0) continue;
      rest.push(line.trim());
      continue;
    }
    break;
  }
  const joined = rest.join(raw === "|" ? "\n" : " ").trim();
  return joined || unquote(raw);
}

function unquote(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}
