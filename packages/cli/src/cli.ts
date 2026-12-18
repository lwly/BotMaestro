#!/usr/bin/env node
import { fetchHarnessHealth, runLocalDoctor } from "./doctor.js";
import type { ProbeResult } from "@botmaestro/protocol";

const cmd = process.argv[2];

if (cmd === "serve" || !cmd) {
  await import("@botmaestro/harness/dist/main.js");
} else if (cmd === "doctor") {
  const host = process.env.BOTMAESTRO_HOST ?? "127.0.0.1";
  const port = process.env.BOTMAESTRO_PORT ?? "8799";
  const local = await runLocalDoctor();
  const remote = await fetchHarnessHealth(host, port);

  const report = {
    ...local,
    harness: remote,
  };

  const harnessOk =
    remote.reachable &&
    typeof remote.health === "object" &&
    remote.health !== null &&
    (remote.health as { ok?: boolean }).ok === true;

  console.log(harnessOk ? "Harness 正常" : "Harness 未连接或异常");
  for (const engine of local.localEngines) {
    console.log(formatEngineLine(engine));
  }
  console.log(`数据目录 ${local.dataDir}：${local.dataDirWritable ? "可写" : "不可写"}`);
  console.log(JSON.stringify(report, null, 2));

  const anyInstalled = local.localEngines.some((e) => e.installed);
  const ok = local.dataDirWritable && (harnessOk || anyInstalled);
  process.exit(ok ? 0 : 1);
} else {
  console.error(`未知命令: ${cmd}\n用法: botmaestro [serve|doctor]`);
  process.exit(1);
}

function formatEngineLine(engine: ProbeResult): string {
  const label =
    engine.engine === "cursor"
      ? "Cursor Agent"
      : engine.engine === "codebuddy"
        ? "CodeBuddy"
        : engine.engine === "deepseek"
          ? "dsh"
          : engine.engine === "devin"
            ? "Devin"
            : engine.engine === "claude"
              ? "Claude Code"
              : engine.engine === "opencode"
                ? "OpenCode"
                : engine.engine === "kiro"
                  ? "Kiro"
                  : engine.engine === "copilot"
                    ? "GitHub Copilot"
                    : engine.engine === "qoder"
                      ? "Qoder"
                      : engine.engine === "qodercn"
                        ? "Qoder CN"
                        : engine.engine === "grok"
                          ? "Grok Build"
                          : engine.engine === "gemini"
                            ? "Gemini CLI"
                            : "Codex";
  const auth =
    engine.loggedIn === true
      ? "已登录"
      : engine.loggedIn === false
        ? "未登录"
        : "未知";
  const version = engine.version ? ` (${engine.version})` : "";
  const detail =
    !engine.installed && engine.detail ? ` · ${engine.detail}` : "";
  return `${label}：${engine.installed ? "已安装" : "未安装"}${version} · 登录 ${auth}${detail}`;
}
