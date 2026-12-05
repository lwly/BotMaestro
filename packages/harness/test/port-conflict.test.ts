import { describe, expect, it, vi } from "vitest";
import {
  EXIT_PORT_OCCUPIED,
  probeAuthorizedEndpoint,
  probeExistingHarness,
} from "../src/http/port-conflict.js";

/** 极简 Response stub（测试环境无需完整 Response 语义）。 */
const jsonResponse = (ok: boolean, status: number) =>
  ({ ok, status }) as unknown as Response;

describe("probeExistingHarness", () => {
  it("returns true when /health responds 2xx", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(true, 200));
    await expect(
      probeExistingHarness("127.0.0.1", 8799, fetchImpl as unknown as typeof fetch),
    ).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:8799/health",
      expect.anything(),
    );
  });

  it("returns false on non-2xx or network error", async () => {
    const failing = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(
      probeExistingHarness("127.0.0.1", 8799, failing as unknown as typeof fetch),
    ).resolves.toBe(false);

    const notOk = vi.fn(async () => jsonResponse(false, 500));
    await expect(
      probeExistingHarness("127.0.0.1", 8799, notOk as unknown as typeof fetch),
    ).resolves.toBe(false);
  });
});

describe("probeAuthorizedEndpoint", () => {
  it("passes the local token via x-botmaestro-token header", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(true, 200));
    await expect(
      probeAuthorizedEndpoint(
        "127.0.0.1",
        8799,
        "tok-A",
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:8799/engines/status",
      expect.objectContaining({
        headers: { "x-botmaestro-token": "tok-A" },
      }),
    );
  });

  it("rejects mismatched-token instances (401 → false → exit 78 path)", async () => {
    // 场景：孤儿 harness 持旧 token A，新进程带 token B 探测 → 401
    const fetchImpl = vi.fn(async () => jsonResponse(false, 401));
    await expect(
      probeAuthorizedEndpoint(
        "127.0.0.1",
        8799,
        "tok-B",
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBe(false);
  });

  it("rejects when the local token is empty", async () => {
    const fetchImpl = vi.fn();
    await expect(
      probeAuthorizedEndpoint(
        "127.0.0.1",
        8799,
        "",
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("EXIT_PORT_OCCUPIED", () => {
  it("uses sysexits EX_CONFIG (78) as the dedicated exit code", () => {
    expect(EXIT_PORT_OCCUPIED).toBe(78);
  });
});
