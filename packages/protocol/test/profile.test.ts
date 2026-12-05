import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("warns once when BOTMAESTRO_PROFILE is set but unrecognized", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(resolveProfile({ BOTMAESTRO_PROFILE: "staging" })).toBe("dev");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain("BOTMAESTRO_PROFILE");
      expect(resolveProfile({})).toBe("dev");
      expect(resolveProfile({ BOTMAESTRO_PROFILE: "  " })).toBe("dev");
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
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

describe("profile.ts browser-safe 防回归", () => {
  it("源码不得包含任何 node 内建模块导入（会被 ui 的 Vite bundle 拉爆）", () => {
    const source = readFileSync(
      new URL("../src/profile.ts", import.meta.url),
      "utf8",
    );
    // 覆盖静态 import / 动态 import("node:xxx") / require 等一切形式
    expect(source).not.toMatch(/from\s*["']node:/);
    expect(source).not.toMatch(/import\s*\(\s*["']node:/);
    expect(source).not.toMatch(/require\s*\(\s*["']node:/);
  });

  it("home 为空时回退到相对路径（与原 node:path.join 行为一致）", () => {
    const prod = profileDefaults("production", "");
    expect(prod.dataDir).toBe(".botmaestro");
    expect(prod.syncMockDir).toBe(".botmaestro-sync-mock");
    const dev = profileDefaults("dev", "");
    expect(dev.dataDir).toBe(".botmaestro-dev");
    expect(dev.syncMockDir).toBe(".botmaestro-dev-sync-mock");
  });
});
