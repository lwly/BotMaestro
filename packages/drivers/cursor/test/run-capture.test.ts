import { describe, expect, it } from "vitest";
import { runCapture } from "@botmaestro/driver-core";

/** 用 node -e 起一个真实子进程来验证 runCapture 的各条 resolve/reject 路径。 */
describe("runCapture", () => {
  it("resolves early when output lands but process lingers (print-then-hang)", async () => {
    const started = Date.now();
    const out = await runCapture(
      process.execPath,
      ["-e", 'console.log("hello-models"); setTimeout(() => {}, 10000);'],
      { timeoutMs: 8_000, idleMs: 300 },
    );
    const elapsed = Date.now() - started;
    expect(out).toContain("hello-models");
    // 进程会挂 10s；空闲判定应在 ~1s 内返回，远小于 8s 硬超时
    expect(elapsed).toBeLessThan(5_000);
  }, 15_000);

  it("rejects with ETIMEDOUT on hard timeout with no output", async () => {
    const promise = runCapture(
      process.execPath,
      ["-e", "setTimeout(() => {}, 5000);"],
      { timeoutMs: 500, idleMs: 10_000 },
    );
    await expect(promise).rejects.toMatchObject({
      code: "ETIMEDOUT",
      message: "probe timeout",
    });
  }, 10_000);

  it("resolves output on non-zero exit when output is present", async () => {
    const out = await runCapture(
      process.execPath,
      ["-e", 'console.error("Error: Authentication required."); process.exit(1);'],
      { timeoutMs: 8_000, idleMs: 300 },
    );
    expect(out).toContain("Authentication required");
  }, 15_000);

  it("rejects exit code when no output and non-zero exit", async () => {
    const promise = runCapture(process.execPath, ["-e", "process.exit(3);"], {
      timeoutMs: 8_000,
      idleMs: 300,
    });
    await expect(promise).rejects.toThrow("exit 3");
  }, 15_000);
});
