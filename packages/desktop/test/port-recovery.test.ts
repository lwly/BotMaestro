import { describe, expect, it, vi } from "vitest";
import { terminateStaleHarness } from "../src/port-recovery.js";
import type { PortOccupierInfo } from "../src/port-occupier.js";

const harnessInfo = (pid: number): PortOccupierInfo => ({
  kind: "botmaestro-harness",
  pid,
  path: "/Applications/BotMaestro.app/Contents/Resources/harness",
  evidence: "cwd",
});

const foreignInfo = (pid: number): PortOccupierInfo => ({
  kind: "foreign",
  pid,
  path: "/Users/demo",
  evidence: "cwd",
});

/** 构造可编排的 stillOccupies / probe / kill mock。 */
function makeEnv(options: {
  pid: number;
  port: number;
  occupyingAfterTerm: boolean;
  occupyingAfterKill: boolean;
}) {
  let sigterm = false;
  let sigkill = false;
  const kill = vi.fn(
    (pid: number, signal: number | NodeJS.Signals): void => {
      if (signal === 0) {
        // SIGKILL 后进程视为死亡；SIGTERM 后仍存活（由 occupyingAfterTerm 控制）
        if (sigkill) throw new Error("ESRCH");
        return;
      }
      if (signal === "SIGTERM") sigterm = true;
      if (signal === "SIGKILL") sigkill = true;
    },
  );
  const stillOccupies = vi.fn((_pid: number, _port: number): boolean => {
    if (sigkill) return options.occupyingAfterKill;
    if (sigterm) return options.occupyingAfterTerm;
    return true; // 初始：占用中
  });
  const probe = vi.fn(async (_url: string): Promise<boolean> => stillOccupies(options.pid, options.port));
  const sleep = vi.fn(async () => undefined);
  const classify = vi.fn((_pid: number) => harnessInfo(options.pid));
  return { kill, stillOccupies, probe, sleep, classify, signals: () => ({ sigterm, sigkill }) };
}

describe("terminateStaleHarness", () => {
  it("SIGTERM 后端口释放 → 返回 true，且不发送 SIGKILL", async () => {
    const env = makeEnv({ pid: 100, port: 8799, occupyingAfterTerm: false, occupyingAfterKill: false });
    const result = await terminateStaleHarness({
      pid: 100,
      port: 8799,
      url: "http://127.0.0.1:8799",
      timeoutMs: 1000,
      kill: env.kill,
      probe: env.probe,
      sleep: env.sleep,
      stillOccupies: env.stillOccupies,
      classify: env.classify,
    });
    expect(result).toBe(true);
    expect(env.signals().sigterm).toBe(true);
    expect(env.signals().sigkill).toBe(false);
  });

  it("SIGTERM 无效 → SIGKILL 兜底一次后释放 → 返回 true", async () => {
    const env = makeEnv({ pid: 101, port: 8799, occupyingAfterTerm: true, occupyingAfterKill: false });
    const result = await terminateStaleHarness({
      pid: 101,
      port: 8799,
      timeoutMs: 50,
      intervalMs: 5,
      kill: env.kill,
      probe: env.probe,
      sleep: env.sleep,
      stillOccupies: env.stillOccupies,
      classify: env.classify,
    });
    expect(result).toBe(true);
    expect(env.signals().sigterm).toBe(true);
    expect(env.signals().sigkill).toBe(true);
  });

  it("SIGKILL 后端口仍被占 → 返回 false（弹回指引）", async () => {
    const env = makeEnv({ pid: 102, port: 8799, occupyingAfterTerm: true, occupyingAfterKill: true });
    const result = await terminateStaleHarness({
      pid: 102,
      port: 8799,
      timeoutMs: 30,
      intervalMs: 5,
      kill: env.kill,
      probe: env.probe,
      sleep: env.sleep,
      stillOccupies: env.stillOccupies,
      classify: env.classify,
    });
    expect(result).toBe(false);
    expect(env.signals().sigkill).toBe(true);
  });

  it("杀前复核：PID 已不再占用端口（PID 复用场景）→ 不发任何信号，返回 false", async () => {
    const kill = vi.fn();
    const result = await terminateStaleHarness({
      pid: 103,
      port: 8799,
      stillOccupies: () => false,
      classify: () => harnessInfo(103),
      kill,
      probe: async () => true,
      sleep: async () => undefined,
    });
    expect(result).toBe(false);
    expect(kill).not.toHaveBeenCalled();
  });

  it("杀前复核：身份变为 foreign（PID 被无关进程复用）→ 不误杀，返回 false", async () => {
    const kill = vi.fn();
    const result = await terminateStaleHarness({
      pid: 104,
      port: 8799,
      stillOccupies: () => true,
      classify: () => foreignInfo(104),
      kill,
      probe: async () => true,
      sleep: async () => undefined,
    });
    expect(result).toBe(false);
    expect(kill).not.toHaveBeenCalled();
  });

  it("释放判定以 probe 连不上为准（lsof 一直报占用的场景）", async () => {
    const kill = vi.fn();
    let probeCalls = 0;
    const probe = vi.fn(async () => (probeCalls++ > 0 ? false : true));
    const result = await terminateStaleHarness({
      pid: 105,
      port: 8799,
      stillOccupies: () => true, // lsof 始终报占用
      classify: () => harnessInfo(105),
      kill,
      probe,
      sleep: async () => undefined,
    });
    // 第二次 probe 连不上 → 视为已释放
    expect(result).toBe(true);
    expect(kill).toHaveBeenCalledWith(105, "SIGTERM");
    expect(probeCalls).toBeGreaterThanOrEqual(2);
  });
});
