import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  parseProfile,
  profileDefaults,
  resolveDataDir,
  resolveProfile,
} from "../src/profile.js";

/** 保存/恢复 env，避免用例间互相污染。 */
const ENV_KEYS = ["BOTMAESTRO_PROFILE", "BOTMAESTRO_DATA_DIR"] as const;
const saved = new Map<string, string | undefined>();
afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    saved.delete(key);
  }
});

function withEnv(key: (typeof ENV_KEYS)[number], value: string): void {
  if (!saved.has(key)) saved.set(key, process.env[key]);
  process.env[key] = value;
}

describe("parseProfile", () => {
  it("accepts production/prod and dev/development", () => {
    expect(parseProfile("production")).toBe("production");
    expect(parseProfile("prod")).toBe("production");
    expect(parseProfile("dev")).toBe("dev");
    expect(parseProfile("development")).toBe("dev");
  });

  it("trims case-insensitively and rejects unknown values", () => {
    expect(parseProfile(" DEV ")).toBe("dev");
    expect(parseProfile("staging")).toBeUndefined();
    expect(parseProfile(undefined)).toBeUndefined();
    expect(parseProfile("")).toBeUndefined();
  });
});

describe("resolveProfile", () => {
  it("defaults to dev when BOTMAESTRO_PROFILE is unset", () => {
    expect(resolveProfile({})).toBe("dev");
  });

  it("honors explicit env", () => {
    expect(resolveProfile({ BOTMAESTRO_PROFILE: "production" })).toBe(
      "production",
    );
    expect(resolveProfile({ BOTMAESTRO_PROFILE: "dev" })).toBe("dev");
  });

  it("falls back to dev on invalid env values", () => {
    expect(resolveProfile({ BOTMAESTRO_PROFILE: "staging" })).toBe("dev");
  });
});

describe("profileDefaults", () => {
  it("production keeps historical values verbatim (8799 / ~/.botmaestro / 8790)", () => {
    const d = profileDefaults("production", "/home/x");
    expect(d.port).toBe(8799);
    expect(d.dataDir).toBe(join("/home/x", ".botmaestro"));
    expect(d.relayPort).toBe(8790);
    expect(d.relayUrl).toBe("ws://127.0.0.1:8790/ws");
    expect(d.syncMockDir).toBe(join("/home/x", ".botmaestro-sync-mock"));
  });

  it("dev uses isolated -dev suffixes (8800 / ~/.botmaestro-dev / 8791)", () => {
    const d = profileDefaults("dev", "/home/x");
    expect(d.port).toBe(8800);
    expect(d.dataDir).toBe(join("/home/x", ".botmaestro-dev"));
    expect(d.relayPort).toBe(8791);
    expect(d.relayUrl).toBe("ws://127.0.0.1:8791/ws");
    expect(d.syncMockDir).toBe(join("/home/x", ".botmaestro-dev-sync-mock"));
  });
});

describe("resolveDataDir", () => {
  it("explicit BOTMAESTRO_DATA_DIR wins over profile default", () => {
    expect(resolveDataDir({ BOTMAESTRO_DATA_DIR: "/tmp/custom" })).toBe(
      "/tmp/custom",
    );
    expect(
      resolveDataDir({
        BOTMAESTRO_DATA_DIR: "/tmp/custom",
        BOTMAESTRO_PROFILE: "production",
      }),
    ).toBe("/tmp/custom");
  });

  it("falls back to profile default dataDir", () => {
    const home = homedir();
    expect(resolveDataDir({})).toBe(join(home, ".botmaestro-dev"));
    expect(
      resolveDataDir({ BOTMAESTRO_PROFILE: "production" }),
    ).toBe(join(home, ".botmaestro"));
  });

  it("reads from process.env by default", () => {
    withEnv("BOTMAESTRO_PROFILE", "production");
    withEnv("BOTMAESTRO_DATA_DIR", "");
    expect(resolveDataDir()).toBe(join(homedir(), ".botmaestro"));
  });
});
