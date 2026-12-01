import { webcrypto } from "node:crypto";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SeenIds, openJson, rpcParamsAad, sealJson } from "./sealed-box.js";

if (!globalThis.crypto?.getRandomValues) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

describe("sealed box", () => {
  it("round-trips json and rejects the wrong key, aad, and stale timestamp", async () => {
    const key = randomBytes(32).toString("base64");
    const other = randomBytes(32).toString("base64");
    const aad = rpcParamsAad("send_message", "rpc-1", "dev-1");
    const box = await sealJson(key, { text: "只有两端能看" }, aad);
    expect(JSON.stringify(box)).not.toContain("只有两端能看");
    await expect(openJson(key, box, aad)).resolves.toEqual({ text: "只有两端能看" });
    await expect(openJson(other, box, aad)).rejects.toThrow();
    await expect(openJson(key, box, rpcParamsAad("interrupt", "rpc-1", "dev-1"))).rejects.toThrow();
    await expect(openJson(key, box, aad, Date.now() + 10 * 60 * 1000)).rejects.toThrow(/过期/);
  });

  it("rejects a repeated rpc id inside the window", () => {
    const seen = new SeenIds(1_000);
    expect(seen.claim("rpc-1", 0)).toBe(true);
    expect(seen.claim("rpc-1", 500)).toBe(false);
    expect(seen.claim("rpc-1", 1_000)).toBe(true);
  });
});
