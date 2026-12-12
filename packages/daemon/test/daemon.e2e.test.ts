import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DaemonServer } from "../src/server.js";
import { DaemonProcessHost } from "@botmaestro/driver-core";

async function makeDaemon(): Promise<{ server: DaemonServer; host: DaemonProcessHost; socketPath: string }> {
  const dir = await mkdtemp(join(tmpdir(), "bm-daemon-"));
  const socketPath = join(dir, "daemon.sock");
  const server = new DaemonServer(socketPath);
  await server.listen();
  const host = new DaemonProcessHost(socketPath);
  return { server, host, socketPath };
}

const ECHO_ARGV = (text: string) => [process.execPath, "-e", `console.log(${JSON.stringify(text)})`];

describe("daemon 骨架（TECH v0.7 §6）", () => {
  it("Unix socket 仅当前用户可读写", async () => {
    const { server, host, socketPath } = await makeDaemon();
    try {
      if (process.platform !== "win32") {
        expect((await stat(socketPath)).mode & 0o777).toBe(0o600);
      }
    } finally {
      await host.disconnect();
      await server.close();
    }
  });

  it("抢占防护：存活实例的 socket 不被第二个实例顶掉", async () => {
    const { server, host, socketPath } = await makeDaemon();
    try {
      const rival = new DaemonServer(socketPath);
      await expect(rival.listen()).rejects.toThrow(/拒绝抢占/);
      // 原实例毫发无损：socket 仍可连接使用
      const list = await host.list();
      expect(Array.isArray(list)).toBe(true);
    } finally {
      await host.disconnect();
      await server.close();
    }
  });

  it("陈旧 socket（无监听者）清理后正常监听", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-daemon-stale-"));
    const socketPath = join(dir, "daemon.sock");
    // 造一个陈旧 socket：bind 后立刻 close，文件残留（close 不删文件的场景模拟）
    const first = new DaemonServer(socketPath);
    await first.listen();
    // 不走 server.close（会 rm），直接销毁 server 模拟崩溃残留
    await new Promise<void>((resolve) => {
      (first as unknown as { server: { close: (cb: () => void) => void } }).server.close(() => resolve());
    });
    const second = new DaemonServer(socketPath);
    await second.listen();
    try {
      const host = new DaemonProcessHost(socketPath);
      const list = await host.list();
      expect(Array.isArray(list)).toBe(true);
      await host.disconnect();
    } finally {
      await second.close();
    }
  });

  it("socket 目录权限 0700（权限窗口防护）", async () => {
    const { server, host, socketPath } = await makeDaemon();
    try {
      if (process.platform !== "win32") {
        const { dirname } = await import("node:path");
        expect((await stat(dirname(socketPath))).mode & 0o777).toBe(0o700);
      }
    } finally {
      await host.disconnect();
      await server.close();
    }
  });

  it("spawn → stdout 流 → exit；list 含 owner", async () => {
    const { server, host } = await makeDaemon();
    try {
      const proc = await host.spawn({
        id: "probe:test1",
        argv: ECHO_ARGV("hello-daemon"),
        cwd: process.cwd(),
        purpose: "probe",
      });
      expect(proc.pid).toBeGreaterThan(0);

      const out = await readAll(proc.stdout);
      expect(out).toBe("hello-daemon\n");
      const exit = await proc.exit;
      expect(exit.code).toBe(0);

      // 已退出进程保留在清单里（alive:false，缓冲供回放）
      const list = await host.list();
      expect(list.find((p) => p.id === "probe:test1")?.alive).toBe(false);
    } finally {
      await host.disconnect();
      await server.close();
    }
  });

  it("环形缓冲：replay 拿到最近输出（含结构化 fd 区分）", async () => {
    const { server, host } = await makeDaemon();
    try {
      const procId = "turn:ring1";
      const proc = await host.spawn({
        id: procId,
        argv: [process.execPath, "-e", "console.log('line-1'); console.error('err-1'); console.log('line-2');"],
        cwd: process.cwd(),
        purpose: "turn",
      });
      await proc.exit;

      const text = await host.replay(procId, 64 * 1024);
      expect(text).toContain("line-1");
      expect(text).toContain("err-1");
      expect(text).toContain("line-2");

      const structured = await host.replayChunks(procId);
      expect(structured?.chunks.some((c) => c.fd === "stderr")).toBe(true);

      // 不存在的进程返回 null
      expect(await host.replay("nope", 1024)).toBeNull();
    } finally {
      await host.disconnect();
      await server.close();
    }
  });

  it("stdin：写入并关闭（pipe 模式）", async () => {
    const { server, host } = await makeDaemon();
    try {
      const proc = await host.spawn({
        id: "turn:stdin1",
        argv: [
          process.execPath,
          "-e",
          "let buf=''; process.stdin.on('data', (d) => (buf += d)); process.stdin.on('end', () => { console.log('got:' + buf.trim()); });",
        ],
        cwd: process.cwd(),
        stdin: "pipe",
        purpose: "turn",
      });
      proc.stdin?.write("任务文本");
      proc.stdin?.end();
      const out = await readAll(proc.stdout);
      expect(out).toBe("got:任务文本\n");
      await proc.exit;
    } finally {
      await host.disconnect();
      await server.close();
    }
  });

  it("kill：SIGKILL 终止进程并以 signal 记录退出", async () => {
    const { server, host } = await makeDaemon();
    try {
      const proc = await host.spawn({
        id: "turn:kill1",
        argv: [process.execPath, "-e", "setInterval(() => {}, 1000);"],
        cwd: process.cwd(),
        purpose: "turn",
      });
      // 确认活着
      const before = await host.list();
      expect(before.find((p) => p.id === "turn:kill1")?.alive).toBe(true);
      await proc.kill("SIGKILL");
      const exit = await proc.exit;
      expect(exit.signal).toBe("SIGKILL");
      const after = await host.list();
      expect(after.find((p) => p.id === "turn:kill1")?.alive).toBe(false);
    } finally {
      await host.disconnect();
      await server.close();
    }
  });

  it("createProcessHost：未设 env 回落进程内宿主；daemon 版接口行为与现状等价", async () => {
    const { createProcessHost } = await import("@botmaestro/driver-core");
    const saved = process.env.BOTMAESTRO_DAEMON_SOCKET;
    delete process.env.BOTMAESTRO_DAEMON_SOCKET;
    try {
      const host = createProcessHost();
      expect(host.constructor.name).not.toBe("DaemonProcessHost");
    } finally {
      if (saved !== undefined) process.env.BOTMAESTRO_DAEMON_SOCKET = saved;
    }
  });
});

function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = "";
    stream.on("data", (c: Buffer) => (out += c.toString()));
    stream.on("end", () => resolve(out));
    stream.on("error", reject);
  });
}

describe("M3-2 重连对账（TECH §6.1）", () => {
  it("断连→重连：缺口经 replay 补回原流（先 replay 再续流）", async () => {
    const { server, host } = await makeDaemon();
    try {
      const proc = await host.spawn({
        id: "turn:reconnect1",
        argv: [
          process.execPath,
          "-e",
          [
            "console.log('before-1');",
            "setTimeout(() => console.log('after-1'), 300);",
            "setTimeout(() => console.log('after-2'), 600);",
            "setTimeout(() => process.exit(0), 900);",
          ].join(""),
        ],
        cwd: process.cwd(),
        purpose: "turn",
      });

      // 收到第一段输出后模拟断连
      await waitlines(proc.stdout, "before-1");
      host.disconnect();

      // 断连期间进程继续输出 after-1；重连后应补回
      const collected: string[] = [];
      const got = new Promise<void>((resolve) => {
        proc.stdout.on("data", (c: Buffer) => {
          collected.push(c.toString());
          if (collected.join("").includes("after-2")) resolve();
        });
      });
      await new Promise((r) => setTimeout(r, 200));
      void host.list(); // 触发重连
      const exit = await proc.exit;
      expect(exit.code).toBe(0);
      await Promise.race([got, new Promise((r) => setTimeout(r, 3000))]);
      const all = collected.join("");
      expect(all).toContain("after-1");
      expect(all).toContain("after-2");
      // 无重复：after-1 只出现一次
      expect(all.split("after-1").length - 1).toBe(1);
    } finally {
      await host.disconnect();
      await server.close();
    }
  });
});

function waitlines(stream: NodeJS.ReadableStream, needle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let out = "";
    const onData = (c: Buffer): void => {
      out += c.toString();
      if (out.includes(needle)) {
        stream.off("data", onData);
        resolve();
      }
    };
    stream.on("data", onData);
    stream.on("error", reject);
  });
}
