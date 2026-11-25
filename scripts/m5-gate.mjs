#!/usr/bin/env node
/**
 * M5 Secure-Accept gate（对齐 docs/INTERNAL-TEST.md §10 #11–13 / G11）。
 *
 * 边界：编排 typecheck + m5-gate 双设备/暂停/删云端/transcript 加密用例，
 * 不复制 m1/m2 门禁。人工双 Harness 步骤见 INTERNAL-TEST「M5 双设备」。
 *
 * 用法：pnpm m5:gate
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

console.log(`BotMaestro M5 secure-accept gate
文档：docs/INTERNAL-TEST.md（M5 / §10 #11–13）
加密与 TLS：docs/TECH.md §19.5–19.6 · docs/SERVER.md §6.4
`);

run("typecheck", ["typecheck"]);
run("m5-gate", [
  "--filter",
  "@botmaestro/harness",
  "test",
  "--",
  "test/m5-gate.test.ts",
]);
run("sync-flow", [
  "--filter",
  "@botmaestro/harness",
  "test",
  "--",
  "test/sync-flow.test.ts",
]);

console.log(`
✅ M5 自动化门禁通过（typecheck + m5-gate + sync-flow）。

人工 / 可选项（不挡本脚本）：
  · 两 Harness 实例双设备清单 → docs/INTERNAL-TEST.md「M5 双设备」
  · 设置页：暂停同步、失败重试、删除云端数据（保留本机）
  · TLS：生产必须 TLS 1.2+；本机 mock 明文 loopback 仅开发
`);
