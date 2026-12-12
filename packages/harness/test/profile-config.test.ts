import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

/**
 * profile 分支用例（dev 与打包版隔离）：
 * - 未设置 BOTMAESTRO_PROFILE 默认 dev（8800 / ~/.botmaestro-dev）；
 * - BOTMAESTRO_PROFILE=production 走历史默认值（8799 / ~/.botmaestro / 8790）；
 * - 显式 env 覆盖优先于 profile 默认值；
 * - overrides（测试注入）优先级保持不变。
 */
const ENV_KEYS = [
  "BOTMAESTRO_PROFILE",
  "BOTMAESTRO_DATA_DIR",
  "BOTMAESTRO_PORT",
  "BOTMAESTRO_RELAY_URL",
  "BOTMAESTRO_RELAY_ENABLED",
  "BOTMAESTRO_SYNC_MOCK_DIR",
  "BOTMAESTRO_PARENT_WATCH",
  "BOTMAESTRO_SHUTDOWN_TURNS",
] as const;
const saved = new Map<string, string | undefined>();
afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    saved.delete(key);
  }
});

function withEnv(key: (typeof ENV_KEYS)[number], value: string | undefined): void {
  if (!saved.has(key)) saved.set(key, process.env[key]);
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

describe("loadConfig profile 默认值", () => {
  it("未设置 profile 默认 dev：8800 / ~/.botmaestro-dev / relay 8791", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    const config = loadConfig();
    expect(config.profile).toBe("dev");
    expect(config.port).toBe(8800);
    expect(config.dataDir).toBe(join(homedir(), ".botmaestro-dev"));
    expect(config.relayUrl).toBe("ws://127.0.0.1:8791/ws");
    expect(config.syncMockDir).toBe(join(homedir(), ".botmaestro-dev-sync-mock"));
  });

  it("production profile 与历史行为逐值一致：8799 / ~/.botmaestro / 8790", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    withEnv("BOTMAESTRO_PROFILE", "production");
    const config = loadConfig();
    expect(config.profile).toBe("production");
    expect(config.port).toBe(8799);
    expect(config.dataDir).toBe(join(homedir(), ".botmaestro"));
    expect(config.relayUrl).toBe("ws://127.0.0.1:8790/ws");
    expect(config.syncMockDir).toBe(join(homedir(), ".botmaestro-sync-mock"));
  });
});

describe("loadConfig env 覆盖优先", () => {
  it("显式 BOTMAESTRO_PORT / BOTMAESTRO_DATA_DIR / BOTMAESTRO_RELAY_URL 覆盖 profile 默认", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    withEnv("BOTMAESTRO_PROFILE", "dev");
    withEnv("BOTMAESTRO_PORT", "9001");
    withEnv("BOTMAESTRO_DATA_DIR", "/tmp/bm-override");
    withEnv("BOTMAESTRO_RELAY_URL", "ws://127.0.0.1:9999/ws");
    const config = loadConfig();
    expect(config.port).toBe(9001);
    expect(config.dataDir).toBe("/tmp/bm-override");
    expect(config.relayUrl).toBe("ws://127.0.0.1:9999/ws");
  });

  it("production profile 下显式 env 仍然生效", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    withEnv("BOTMAESTRO_PROFILE", "production");
    withEnv("BOTMAESTRO_PORT", "9002");
    const config = loadConfig();
    expect(config.port).toBe(9002);
    expect(config.dataDir).toBe(join(homedir(), ".botmaestro"));
  });
});

describe("loadConfig overrides 注入（既有测试口径不变）", () => {
  it("overrides.dataDir 优先于 profile 默认值", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    const config = loadConfig({ dataDir: "/tmp/bm-test" });
    expect(config.dataDir).toBe("/tmp/bm-test");
    expect(config.profile).toBe("dev");
  });

  it("overrides.syncMockDir 优先于 profile 默认值", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    const config = loadConfig({ syncMockDir: "/tmp/bm-mock" });
    expect(config.syncMockDir).toBe("/tmp/bm-mock");
  });

  it("overrides.relayUrl 优先于 profile 默认值", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    const config = loadConfig({ relayUrl: "ws://127.0.0.1:9998/ws" });
    expect(config.relayUrl).toBe("ws://127.0.0.1:9998/ws");
  });
});

describe("loadConfig 父进程死亡探测开关（BOTMAESTRO_PARENT_WATCH）", () => {
  it("未设置 env 默认开启", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    expect(loadConfig().parentWatchEnabled).toBe(true);
  });

  it("显式 false / 0 / FALSE / 0（含空白）关闭", () => {
    for (const value of ["false", "0", "FALSE", " 0 "]) {
      withEnv("BOTMAESTRO_PARENT_WATCH", value);
      expect(loadConfig().parentWatchEnabled).toBe(false);
    }
  });

  it("其他取值视为开启", () => {
    for (const value of ["true", "1", "yes"]) {
      withEnv("BOTMAESTRO_PARENT_WATCH", value);
      expect(loadConfig().parentWatchEnabled).toBe(true);
    }
  });

  it("overrides 注入优先于 env", () => {
    withEnv("BOTMAESTRO_PARENT_WATCH", "false");
    expect(loadConfig({ parentWatchEnabled: true }).parentWatchEnabled).toBe(true);
  });
});

describe("loadConfig 远程指挥开关（BOTMAESTRO_RELAY_ENABLED）", () => {
  it("未设置 env 默认关闭，显式 true/1 开启，overrides 优先", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    expect(loadConfig().relayEnabled).toBe(false);

    withEnv("BOTMAESTRO_RELAY_ENABLED", "true");
    expect(loadConfig().relayEnabled).toBe(true);
    expect(loadConfig({ relayEnabled: false }).relayEnabled).toBe(false);
  });
});

describe("loadConfig 优雅退出回合策略（BOTMAESTRO_SHUTDOWN_TURNS）", () => {
  it("未设置 env 默认 keep", () => {
    for (const key of ENV_KEYS) withEnv(key, undefined);
    expect(loadConfig().shutdownTurns).toBe("keep");
  });

  it("显式 terminate 时终止回合；overrides 优先于 env", () => {
    withEnv("BOTMAESTRO_SHUTDOWN_TURNS", "terminate");
    expect(loadConfig().shutdownTurns).toBe("terminate");
    expect(loadConfig({ shutdownTurns: "keep" }).shutdownTurns).toBe("keep");
  });
});
