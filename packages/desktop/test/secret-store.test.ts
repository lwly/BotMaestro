import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SecretStore,
  type SecretCrypto,
} from "../src/secret-store.js";

function mockCrypto(available = true): SecretCrypto {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, "utf8"),
    decryptString: (buf) => {
      const s = buf.toString("utf8");
      if (!s.startsWith("enc:")) throw new Error("bad cipher");
      return s.slice(4);
    },
  };
}

describe("SecretStore", () => {
  it("round-trips encrypted secrets and never writes plaintext", () => {
    const dir = mkdtempSync(join(tmpdir(), "bm-secrets-"));
    const filePath = join(dir, "engine-secrets.enc.json");
    const store = new SecretStore(filePath, mockCrypto());

    expect(store.isAvailable()).toBe(true);
    store.set("cursor", "sk-test-secret");
    expect(store.status()).toEqual({ cursor: true });

    const onDisk = readFileSync(filePath, "utf8");
    expect(onDisk).not.toContain("sk-test-secret");
    const parsed = JSON.parse(onDisk) as { secrets: { cursor?: string } };
    expect(parsed.secrets.cursor).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(Buffer.from(parsed.secrets.cursor!, "base64").toString("utf8")).toBe(
      "enc:sk-test-secret",
    );

    expect(store.loadEnv()).toEqual({ CURSOR_API_KEY: "sk-test-secret" });

    store.clear("cursor");
    expect(store.status()).toEqual({ cursor: false });
    expect(store.loadEnv()).toEqual({});
  });

  it("refuses plaintext persistence when encryption unavailable", () => {
    const dir = mkdtempSync(join(tmpdir(), "bm-secrets-na-"));
    const filePath = join(dir, "engine-secrets.enc.json");
    const store = new SecretStore(filePath, mockCrypto(false));

    expect(store.isAvailable()).toBe(false);
    expect(() => store.set("cursor", "sk-plain")).toThrow(/钥匙串|加密不可用/);
    expect(store.loadEnv()).toEqual({});
  });
});
