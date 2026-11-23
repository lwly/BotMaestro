import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { stopHarness, waitForHealth } from "../src/harness-process.js";
import type { ChildProcess } from "node:child_process";

describe("waitForHealth", () => {
  it("resolves when /health returns ok", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    })) as unknown as typeof fetch;

    await waitForHealth({
      url: "http://127.0.0.1:8799",
      timeoutMs: 1_000,
      intervalMs: 10,
      fetchImpl,
      sleep: async () => undefined,
    });

    expect(fetchImpl).toHaveBeenCalled();
    const calledUrl = (fetchImpl.mock.calls[0] as unknown[])[0];
    expect(calledUrl).toBe("http://127.0.0.1:8799/health");
  });

  it("retries then times out", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;

    await expect(
      waitForHealth({
        url: "http://127.0.0.1:8799",
        timeoutMs: 50,
        intervalMs: 10,
        fetchImpl,
        sleep: async () => undefined,
      }),
    ).rejects.toThrow(/timed out/);
  });
});

describe("stopHarness", () => {
  it("no-ops when child already exited", async () => {
    const child = {
      killed: false,
      exitCode: 0,
      kill: vi.fn(),
      once: vi.fn(),
      off: vi.fn(),
    } as unknown as ChildProcess;

    await stopHarness(child);
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("sends SIGTERM and resolves on exit", async () => {
    const emitter = new EventEmitter();
    const kill = vi.fn((signal?: NodeJS.Signals) => {
      if (signal === "SIGTERM") {
        queueMicrotask(() => emitter.emit("exit", 0, null));
      }
      return true;
    });
    const child = Object.assign(emitter, {
      killed: false,
      exitCode: null as number | null,
      kill,
    }) as unknown as ChildProcess;

    await stopHarness(child, { graceMs: 100, sleep: async () => undefined });
    expect(kill).toHaveBeenCalledWith("SIGTERM");
  });
});
