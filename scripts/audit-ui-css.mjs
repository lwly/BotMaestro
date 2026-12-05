#!/usr/bin/env node
/**
 * V7 UI 样式审计：机械核对 styles.css 与组件的引用一致性，防止重铸后
 * CSS 变量未定义（var() 计算值失效 → 深底黑字不可见）或 JSX 类名缺规则。
 *
 * 产出两类清单：
 *   1) 未定义的 CSS 变量：代码里引用了 var(--x)，但 styles.css 任何作用域
 *      （:root / [data-theme=light] / 组件选择器）都没定义 `--x:`；
 *   2) 未定义的类名：JSX className 里出现、但 styles.css 没有对应 `.x` 规则。
 *
 * 用法：node scripts/audit-ui-css.mjs [--ui-dir packages/ui/src]
 * 退出码：发现问题时 1，干净时 0（可接入 CI / prebuild gate）。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, "..");
const argIdx = process.argv.indexOf("--ui-dir");
const uiDirArg = argIdx >= 0 ? process.argv[argIdx + 1] : undefined;
const uiDir = join(repoRoot, uiDirArg ?? "packages/ui/src");

/** 递归收集目录下指定扩展名的文件 */
function collectFiles(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) collectFiles(p, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

const files = collectFiles(uiDir, [".css", ".tsx", ".ts"]);
const cssFiles = files.filter((f) => f.endsWith(".css"));
const tsFiles = files.filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
const cssText = cssFiles.map((f) => readFileSync(f, "utf8")).join("\n");

// ---------- 1) CSS 变量引用 vs 定义 ----------
// 定义：--x: value（含主题块、内联 style 定义，只要出现 `--x:` 即算定义）
const definedVars = new Set();
for (const m of cssText.matchAll(/(--[a-zA-Z][\w-]*)\s*:/g)) {
  definedVars.add(m[1]);
}

// 引用：var(--x)（含带默认值 var(--x, fallback)，fallback 仍要求主变量有定义意图，故一并上报）
const referencedVars = new Map(); // var -> [{file, line, snippet}]
const varRef = /var\(\s*(--[a-zA-Z][\w-]*)/g;
function scanRefs(text, file) {
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const m of line.matchAll(varRef)) {
      const list = referencedVars.get(m[1]) ?? [];
      list.push({ file, line: i + 1, snippet: line.trim().slice(0, 120) });
      referencedVars.set(m[1], list);
    }
  });
}
for (const f of files) {
  // tsx/ts 内联 style 也可能引用 var(--x)
  scanRefs(readFileSync(f, "utf8"), f.replace(repoRoot + "/", ""));
}
const undefinedVars = [...referencedVars.keys()]
  .filter((v) => !definedVars.has(v))
  .sort();

// ---------- 2) JSX 类名 vs styles.css 规则 ----------
// styles.css 里出现的类选择器 token
const definedClasses = new Set();
for (const m of cssText.matchAll(/\.([a-zA-Z][\w-]*)/g)) {
  definedClasses.add(m[1]);
}

// JSX 中 className 值的字面 token：
//   className="a b" / className={'a'} → 直接拆 token；
//   className={cn("a", cond && "b", `c ${d}`)} → 提取表达式内引号字符串，
//   剔除 ${} 模板插值后拆 token（三元两个分支都是真实类名，一并提取）。
const usedClasses = new Map(); // class -> {file, line}
function extractTokensFromExpr(expr) {
  const tokens = [];
  // 按模板插值 ${...} 切段：紧贴插值边界的 token 是动态前缀（如 engine-${id}），
  // 其真实类名 = 前缀 + 运行时值，用前缀匹配核对
  const segments = expr.split(/\$\{[^}]*\}/g);
  segments.forEach((seg, i) => {
    const dynamicBoundary = i < segments.length - 1;
    for (const m of seg.matchAll(/["'`]([^"'`]*)["'`]/g)) {
      // 跳过比较表达式里的字符串（如 tab === "bot"）：向前看 8 个字符
      const before = seg.slice(Math.max(0, m.index - 8), m.index);
      if (/===|!==|==\s*$/.test(before)) continue;
      const rawTokens = m[1].trim().split(/\s+/).filter(Boolean);
      rawTokens.forEach((token, ti) => {
        if (!/^[\w-]+$/.test(token)) return;
        const atBoundary =
          dynamicBoundary &&
          ti === rawTokens.length - 1 &&
          m.index + m[0].length === seg.length;
        tokens.push({ token, dynamicPrefix: atBoundary });
      });
    }
  });
  return tokens;
}
function scanClassNames(text, file) {
  const relFile = file.replace(repoRoot + "/", "");
  const re = /className\s*=\s*/g;
  for (const m of text.matchAll(re)) {
    let idx = m.index + m[0].length;
    const line = text.slice(0, m.index).split("\n").length;
    let raw = "";
    const q = text[idx];
    if (q === '"' || q === "'") {
      // 纯字符串类名：直接按空白拆 token（内容不含引号字符）
      const end = text.indexOf(q, idx + 1);
      const content = text.slice(idx + 1, end >= 0 ? end : idx + 1);
      for (const token of content.trim().split(/\s+/)) {
        if (/^[\w-]+$/.test(token)) {
          usedClasses.set(token, { file: relFile, line, dynamicPrefix: false });
        }
      }
      continue;
    } else if (q === "{" || q === "`") {
      // 括号/反引号配平，支持跨行表达式 className={cn(...)} / className={`...`}
      const open = q === "{" ? "{" : "`";
      const close = q === "{" ? "}" : "`";
      let depth = 0;
      let end = idx;
      for (let j = idx; j < text.length; j++) {
        const ch = text[j];
        if (open === "`") {
          if (ch === close) {
            end = j;
            break;
          }
          continue;
        }
        if (ch === "{" || ch === "(") depth++;
        else if (ch === "}" || ch === ")") {
          depth--;
          if (depth === 0) {
            end = j;
            break;
          }
        }
      }
      raw = text.slice(idx + 1, end);
    } else {
      continue;
    }
    for (const { token, dynamicPrefix } of extractTokensFromExpr(raw)) {
      usedClasses.set(token, { file: relFile, line, dynamicPrefix });
    }
  }
}
for (const f of tsFiles) {
  scanClassNames(readFileSync(f, "utf8"), f);
}

// 允许清单：运行时注入 / 协议字段做类名 / 通用状态类（CSS 内以属性或后代选择器覆盖）
const ALLOWED_UNMATCHED = new Set([
  // Tailwind/原子类与第三方
  "dark", "light", "hidden", "visible", "active", "selected", "open", "closed",
  "focus", "hover", "disabled", "loading", "streaming", "collapsed", "expanded",
]);

const undefinedClasses = [...usedClasses.keys()].filter((c) => {
  const u = usedClasses.get(c);
  if (definedClasses.has(c) || ALLOWED_UNMATCHED.has(c)) return false;
  // 动态前缀（如 engine-${id}）：styles.css 存在前缀匹配的类即视为已定义
  if (u.dynamicPrefix && [...definedClasses].some((d) => d.startsWith(c))) {
    return false;
  }
  return true;
});

// ---------- 报告 ----------
let hasProblem = false;
if (undefinedVars.length > 0) {
  hasProblem = true;
  console.log(`❌ 未定义的 CSS 变量（${undefinedVars.length} 个）：`);
  for (const v of undefinedVars) {
    const refs = referencedVars.get(v);
    console.log(`  ${v}  ←  ${refs.length} 处引用，例如：`);
    for (const r of refs.slice(0, 3)) {
      console.log(`    ${r.file}:${r.line}  ${r.snippet}`);
    }
  }
} else {
  console.log("✅ CSS 变量：所有 var() 引用均有定义。");
}

if (undefinedClasses.length > 0) {
  hasProblem = true;
  console.log(`❌ styles.css 中无规则的类名（${undefinedClasses.length} 个）：`);
  for (const c of undefinedClasses) {
    const u = usedClasses.get(c);
    console.log(`  .${c}  ←  ${u.file}:${u.line}`);
  }
} else {
  console.log("✅ JSX 类名：所有 className 字面量在 styles.css 均有对应规则。");
}

console.log(
  `\n统计：变量定义 ${definedVars.size} 个 / 引用 ${referencedVars.size} 个；` +
    `类规则 ${definedClasses.size} 个 / JSX 类名 ${usedClasses.size} 个。`,
);
process.exit(hasProblem ? 1 : 0);
