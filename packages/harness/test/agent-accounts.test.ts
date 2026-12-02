import { existsSync } from "node:fs";
import { mkdtemp, lstat, mkdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EngineAccountMeta, EngineId } from "@botmaestro/protocol";
import type { ProcHandle } from "@botmaestro/driver-core";
import { AgentAccountsService, type AccountsStore, type EngineAccountDriver } from "../src/services/agent-accounts-service.js";

function fakeStore(initial: EngineAccountMeta[] = []): AccountsStore & { saved: EngineAccountMeta[][] } {
  let accounts = initial;
  const saved: EngineAccountMeta[][] = [];
  return {
    async getAccounts() {
      return accounts;
    },
    async saveAccounts(next) {
      accounts = [...next];
      saved.push(next);
    },
    saved,
  };
}

function driverWith(descriptor: EngineAccountDriver["accountDescriptor"]): EngineAccountDriver {
  return {
    capabilities: { usageProbe: false, accounts: true, steer: false, interruptSettle: false },
    accountDescriptor: descriptor,
    loginWith: vi.fn(async (): Promise<ProcHandle> => ({
      id: "login",
      pid: 123,
      stdout: undefined as never,
      stderr: undefined as never,
      exit: Promise.resolve({ code: 0, signal: null }),
      failure: new Promise(() => {}),
      kill: async () => {},
    })),
  };
}

const codexDescriptor = {
  envVar: "CODEX_HOME",
  defaultDir: "~/.codex",
  sharedLinks: ["sessions", "history"],
  loginCommand: ["login"],
};

async function makeFixture() {
  const baseDir = await mkdtemp(join(tmpdir(), "bm-agent-accounts-"));
  const defaultDir = join(baseDir, "fake-home", ".codex");
  // 预置本机默认账号的 sessions/history 目录，供共享软链指向
  await mkdir(join(defaultDir, "sessions"), { recursive: true });
  await mkdir(join(defaultDir, "history"), { recursive: true });
  const store = fakeStore();
  const driver = driverWith({ ...codexDescriptor, defaultDir });
  const svc = new AgentAccountsService(store, (engine: EngineId) => (engine === "codex" ? driver : undefined), {
    baseDir,
  });
  return { svc, store, baseDir, defaultDir, driver };
}

describe("AgentAccountsService（TECH v0.7 §4.1）", () => {
  it("建号：目录创建 + 共享软链 + 元数据落盘；重复 id 冲突", async () => {
    const { svc, baseDir, defaultDir } = await makeFixture();
    const meta = await svc.create("codex", "工作号", "work");
    expect(meta).toMatchObject({ id: "work", engine: "codex", label: "工作号", isDefault: false });

    const dir = join(baseDir, "codex", "work");
    const sessionsLink = await lstat(join(dir, "sessions"));
    expect(sessionsLink.isSymbolicLink()).toBe(true);
    expect(existsSync(join(dir, "sessions"))).toBe(true);
    // 软链解析后指向默认账号目录（macOS /var 与 /private/var 符号链接归一）
    expect(await realpath(join(dir, "sessions"))).toBe(await realpath(join(defaultDir, "sessions")));

    await expect(svc.create("codex", "again", "work")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(svc.create("codex", "x", "default")).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(svc.create("codex", "x", "bad id!")).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("默认目录不存在的共享链接跳过，不阻塞建号", async () => {
    const baseDir = await mkdtemp(join(tmpdir(), "bm-agent-accounts-"));
    const store = fakeStore();
    const svc = new AgentAccountsService(
      store,
      (engine) => (engine === "codex" ? driverWith({ ...codexDescriptor, defaultDir: join(baseDir, "no-home", ".codex") }) : undefined),
      { baseDir },
    );
    const meta = await svc.create("codex", "nolink", "nolink");
    expect(meta.id).toBe("nolink");
    // 没有默认目录 → 无软链、也不报错
    expect(existsSync(join(baseDir, "codex", "nolink", "sessions"))).toBe(false);
  });

  it("envFor：default/未知账号不注入，其它账号按 descriptor.envVar 注入账号目录", async () => {
    const { svc, baseDir } = await makeFixture();
    await svc.create("codex", "工作号", "work");
    expect(await svc.envFor("codex", "default")).toEqual({});
    expect(await svc.envFor("codex", undefined)).toEqual({});
    expect(await svc.envFor("codex", "ghost")).toEqual({});
    expect(await svc.envFor("codex", "work")).toEqual({
      CODEX_HOME: join(baseDir, "codex", "work"),
    });
  });

  it("不支持多账号的引擎拒绝建号；删号清理目录与元数据", async () => {
    const { svc, store, baseDir } = await makeFixture();
    await expect(svc.create("cursor", "x")).rejects.toMatchObject({ code: "VALIDATION" });

    await svc.create("codex", "临时", "tmp");
    expect(existsSync(join(baseDir, "codex", "tmp"))).toBe(true);
    await svc.remove("codex", "tmp");
    expect(existsSync(join(baseDir, "codex", "tmp"))).toBe(false);
    expect((await store.getAccounts()).find((a) => a.id === "tmp")).toBeUndefined();
    await expect(svc.remove("codex", "ghost")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.remove("codex", "default")).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("healthCheck：断链与自有目录被检出", async () => {
    const { svc, baseDir } = await makeFixture();
    await svc.create("codex", "工作号", "work");
    // 把 sessions 链接改成断链：删除后重建指向不存在目标
    const linkPath = join(baseDir, "codex", "work", "sessions");
    await rm(linkPath);
    await symlink(join(baseDir, "gone-target"), linkPath, "dir");
    expect(await svc.healthCheck("codex", "work")).toEqual(["sessions"]);
    // history 链接健康
    expect((await svc.healthCheck("codex", "work")).includes("history")).toBe(false);
  });

  it("login：调用 driver.loginWith 并传入账号 env；不支持登录的引擎拒绝", async () => {
    const { svc, driver, baseDir } = await makeFixture();
    await svc.create("codex", "工作号", "work");
    await svc.login("codex", "work");
    expect(driver.loginWith).toHaveBeenCalledWith({ CODEX_HOME: join(baseDir, "codex", "work") }, expect.anything());
    await expect(svc.login("cursor", "work")).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
