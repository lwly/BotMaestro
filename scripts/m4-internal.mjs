#!/usr/bin/env node
/**
 * M4 内测可重复入口（对齐 docs/INTERNAL-TEST.md / PRD §10）。
 *
 * 边界（不重复实现门禁用例）：
 * - m1-gate：health、多轮、interrupt、重启载 transcript、SSE 相关
 * - m2-gate：多 Bot/频道隔离、小队编排、引擎通路（默认 fixture stub）
 * - 本脚本：编排 typecheck + 上述门禁；人工/真机项只打印指针
 *
 * 用法：pnpm m4:internal
 * 可选：BOTMAESTRO_M2_LIVE_ENGINES=1 时把 live 引擎探测交给 m2-gate（仍不挡人工 10 轮）
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function run(label, args) {
  console.log(`\n── ${label} ──\n> pnpm ${args.join(" ")}\n`);
  const result = spawnSync(pnpm, args, {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log(`BotMaestro M4 internal gate
文档：docs/INTERNAL-TEST.md
边界：本入口只编排，不复制 m1-gate / m2-gate 用例。
`);

run("typecheck", ["typecheck"]);
run("m1-gate", [
  "--filter",
  "@botmaestro/harness",
  "test",
  "--",
  "test/m1-gate.test.ts",
]);
run("m2-gate", [
  "--filter",
  "@botmaestro/harness",
  "test",
  "--",
  "test/m2-gate.test.ts",
]);

console.log(`
✅ 自动化部分通过（typecheck + m1-gate + m2-gate）。

人工 / 可选项（不挡本脚本）：
  · 勾选表与顺序 → docs/INTERNAL-TEST.md
  · 三引擎各 10 次真机 turn → 人工（可选 BOTMAESTRO_M2_LIVE_ENGINES=1）
  · a11y 目视 → 审批 Tab/Enter、焦点环、断线横幅
  · Playwright 全量 E2E → 非本里程碑；冒烟由本入口 + 人工清单覆盖
`);
