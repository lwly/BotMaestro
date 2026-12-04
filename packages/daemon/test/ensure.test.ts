import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  ensureDaemonRunning,
  isDaemonAlive,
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

async function tempSocket(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `bm-ensure-${name}-`));
  dirs.push(dir);
  return join(dir, "daemon.sock");
}

describe("daemon 启用点 ensureDaemonRunning", () => {
  it("无 daemon 时拉起子进程并等待 socket 就绪", async () => {
    const socketPath = await tempSocket("spawn");
    const result = await ensureDaemonRunning({ socketPath, timeoutMs: 10_000 });
    spawned.push(result);
    expect(result.spawned).toBe(true);
    expect(result.child).toBeDefined();
    expect(await isDaemonAlive(socketPath)).toBe(true);
  }, 20_000);

  it("已有存活实例时复用（不重复拉起）", async () => {
    const socketPath = await tempSocket("reuse");
    const first = await ensureDaemonRunning({ socketPath, timeoutMs: 10_000 });
    spawned.push(first);
    expect(first.spawned).toBe(true);

    const second = await ensureDaemonRunning({ socketPath, timeoutMs: 10_000 });
    expect(second.spawned).toBe(false);
    expect(second.child).toBeUndefined();
    expect(second.socketPath).toBe(socketPath);
  }, 30_000);

  it("陈旧 socket 文件（进程已死）也能接管启动", async () => {
    const socketPath = await tempSocket("stale");
    // 造一个陈旧 socket 文件：非 socket 的普通文件，connect 会 ECONNREFUSED/ENOTSOCK
    await writeFile(socketPath, "stale");
    const result = await ensureDaemonRunning({ socketPath, timeoutMs: 10_000 });
    spawned.push(result);
    expect(result.spawned).toBe(true);
    expect(await isDaemonAlive(socketPath)).toBe(true);
  }, 30_000);

  it("入口不存在时报错且不悬挂", async () => {
    const socketPath = await tempSocket("missing");
    await expect(
      ensureDaemonRunning({
        socketPath,
        entryPath: join(dirs[dirs.length - 1], "no-such-entry.js"),
        timeoutMs: 3_000,
      }),
    ).rejects.toThrow(/daemon 启动失败/);
    // 子进程 spawn error 后轮询循环应退出并清理，socket 不存活
    expect(await isDaemonAlive(socketPath)).toBe(false);
  }, 15_000);
});
