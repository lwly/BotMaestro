import { mkdtemp, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  DAEMON_ENTRY_ENV,
  isDaemonEntrypoint,
} from "../src/entry-guard.js";
import {
  ensureDaemonRunning,
  isDaemonAlive,
  isSelfEntry,
  stopDaemon,
  type EnsureDaemonResult,
} from "../src/ensure.js";

const spawned: EnsureDaemonResult[] = [];
const dirs: string[] = [];

afterAll(async () => {
  for (const r of spawned) {
    if (r.child) await stopDaemon(r.child, { graceMs: 2_000 });
  }
});

async function tempDir(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `bm-entry-${name}-`));
  dirs.push(dir);
  return dir;
}

/** 假 daemon：先把收到的 BOTMAESTRO_AS_DAEMON 写进戳文件，再监听 Unix socket。 */
function fakeDaemonSource(socketPath: string, stampPath: string): string {
  return [
    `import { writeFileSync } from "node:fs";`,
    `import { createServer } from "node:net";`,
    `writeFileSync(${JSON.stringify(stampPath)}, String(process.env[${JSON.stringify(
      DAEMON_ENTRY_ENV,
    )}] ?? ""));`,
    `createServer((socket) => socket.end()).listen(${JSON.stringify(socketPath)});`,
    ``,
  ].join("\n");
}

describe("daemon 入口守卫 isDaemonEntrypoint", () => {
  it("BOTMAESTRO_AS_DAEMON=1 即视为独立入口（打包版 daemon.js 靠它定夺）", () => {
    const env = { [DAEMON_ENTRY_ENV]: "1" } as NodeJS.ProcessEnv;
    expect(isDaemonEntrypoint("/Applications/BotMaestro.app/Contents/Resources/harness/daemon.js", env)).toBe(
      true,
    );
    // 环境变量优先：即便 argv 看起来是 harness 入口，也走 daemon 分支
    expect(
      isDaemonEntrypoint("/Applications/BotMaestro.app/Contents/Resources/harness/main.js", env),
    ).toBe(true);
    expect(isDaemonEntrypoint(undefined, env)).toBe(true);
  });

  it("无环境变量时沿用 argv 后缀判定（main.ts / daemon/dist/main.js / daemon.js）", () => {
    const env = {} as NodeJS.ProcessEnv;
    expect(isDaemonEntrypoint("/x/packages/daemon/src/main.ts", env)).toBe(true);
    expect(isDaemonEntrypoint("packages/daemon/dist/main.js", env)).toBe(true);
    expect(isDaemonEntrypoint("/Applications/BotMaestro.app/Contents/Resources/harness/daemon.js", env)).toBe(
      true,
    );
  });

  it("harness main.js / 测试运行器 / 空入口 → 不启动 daemon", () => {
    const env = {} as NodeJS.ProcessEnv;
    expect(
      isDaemonEntrypoint("/Applications/BotMaestro.app/Contents/Resources/harness/main.js", env),
    ).toBe(false);
    expect(isDaemonEntrypoint("/repo/node_modules/vitest/vitest.mjs", env)).toBe(false);
    expect(isDaemonEntrypoint(undefined, env)).toBe(false);
    // 非 "1" 的值不生效（空串 / true / 0 仍按 argv 判定）
    expect(
      isDaemonEntrypoint("/Applications/BotMaestro.app/Contents/Resources/harness/main.js", {
        [DAEMON_ENTRY_ENV]: "true",
      } as NodeJS.ProcessEnv),
    ).toBe(false);
  });
});

describe("daemon 自指防护 isSelfEntry", () => {
  it("同一路径（含 ./.. 归一）→ true", () => {
    expect(isSelfEntry("/a/b/main.js", "/a/b/main.js")).toBe(true);
    expect(isSelfEntry("/a/b/../b/main.js", "/a/b/main.js")).toBe(true);
  });

  it("不同入口 / 无 argv1 → false", () => {
    expect(isSelfEntry("/a/b/daemon.js", "/a/b/main.js")).toBe(false);
    expect(isSelfEntry("/a/b/main.js", undefined)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("符号链接指向同一文件 → true（真实路径比较）", async () => {
    const dir = await tempDir("symlink");
    const real = join(dir, "real-entry.mjs");
    await writeFile(real, "// noop\n");
    const link = join(dir, "link-entry.mjs");
    await symlink(real, link);
    expect(isSelfEntry(link, real)).toBe(true);
    expect(await realpath(link)).toBe(await realpath(real));
  });
});

describe("ensureDaemonRunning 自指拒绝", () => {
  it("入口 == 当前进程入口 → 抛错且不 spawn", async () => {
    const dir = await tempDir("self");
    const socketPath = join(dir, "daemon.sock");
    // 本进程入口（vitest 运行器路径）真实存在：realpath 比较必然命中
    await expect(
      ensureDaemonRunning({ socketPath, entryPath: process.argv[1], timeoutMs: 1_000 }),
    ).rejects.toThrow(/自指防护/);
    expect(await isDaemonAlive(socketPath)).toBe(false);
  }, 10_000);

  it.skipIf(process.platform === "win32")("入口经符号链接指向自身 → 同样拒绝", async () => {
    const dir = await tempDir("self-link");
    const socketPath = join(dir, "daemon.sock");
    const link = join(dir, "self-entry.mjs");
    await symlink(process.argv[1], link);
    await expect(
      ensureDaemonRunning({ socketPath, entryPath: link, timeoutMs: 1_000 }),
    ).rejects.toThrow(/自指防护/);
    expect(await isDaemonAlive(socketPath)).toBe(false);
  }, 10_000);
});

describe("ensureDaemonRunning 显式注入 daemon 标记", () => {
  it("拉起的子进程环境含 BOTMAESTRO_AS_DAEMON=1", async () => {
    const dir = await tempDir("env");
    const socketPath = join(dir, "daemon.sock");
    const stampPath = join(dir, "stamp.txt");
    const entryPath = join(dir, "fake-daemon.mjs");
    await writeFile(entryPath, fakeDaemonSource(socketPath, stampPath));

    const result = await ensureDaemonRunning({ socketPath, entryPath, timeoutMs: 10_000 });
    spawned.push(result);
    expect(result.spawned).toBe(true);
    expect(await isDaemonAlive(socketPath)).toBe(true);
    expect((await readFile(stampPath, "utf8")).trim()).toBe("1");
  }, 20_000);
});
