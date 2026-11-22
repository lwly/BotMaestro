#!/usr/bin/env node
const cmd = process.argv[2];

if (cmd === "serve" || !cmd) {
  await import("@botmaestro/harness/dist/main.js");
} else if (cmd === "doctor") {
  const host = process.env.BOTMAESTRO_HOST ?? "127.0.0.1";
  const port = process.env.BOTMAESTRO_PORT ?? "8799";
  try {
    const res = await fetch(`http://${host}:${port}/health`);
    const body = (await res.json()) as { ok: boolean; engines: unknown[] };
    console.log(res.ok && body.ok ? "Harness 正常" : "Harness 异常");
    console.log(JSON.stringify(body, null, 2));
    process.exit(res.ok && body.ok ? 0 : 1);
  } catch {
    console.error(`无法连接 http://${host}:${port}/health`);
    process.exit(1);
  }
} else {
  console.error(`未知命令: ${cmd}\n用法: botmaestro [serve|doctor]`);
  process.exit(1);
}