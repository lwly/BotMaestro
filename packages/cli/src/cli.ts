#!/usr/bin/env node
import { fetchHarnessHealth, runLocalDoctor } from "./doctor.js";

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

  const codex = local.localEngines.find((e) => e.engine === "codex");
  const harnessOk =
    remote.reachable &&
    typeof remote.health === "object" &&
    remote.health !== null &&
    (remote.health as { ok?: boolean }).ok === true;

  console.log(harnessOk ? "Harness 正常" : "Harness 未连接或异常");
  if (codex) {
    const auth =
      codex.loggedIn === true
        ? "已登录"
        : codex.loggedIn === false
          ? "未登录"
          : "未知";
    console.log(
      `Codex：${codex.installed ? "已安装" : "未安装"}${codex.version ? ` (${codex.version})` : ""} · 登录 ${auth}`,
    );
  }
  console.log(`数据目录 ${local.dataDir}：${local.dataDirWritable ? "可写" : "不可写"}`);
  console.log(JSON.stringify(report, null, 2));

  const ok =
    local.dataDirWritable &&
    codex?.installed === true &&
    (harnessOk || codex.installed);
  process.exit(ok ? 0 : 1);
} else {
  console.error(`未知命令: ${cmd}\n用法: botmaestro [serve|doctor]`);
  process.exit(1);
}