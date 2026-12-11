import { describe, expect, it } from "vitest";
import {
  BUNDLED_DAEMON_ENTRY_NAME,
  resolveBundledDaemonEntry,
} from "../src/runtime/daemon-entry.js";

const PACKAGED = "/Applications/BotMaestro.app/Contents/Resources/harness/main.js";
const DEV = "/Users/lwl/work/project/bot/packages/harness/dist/main.js";

describe("resolveBundledDaemonEntry", () => {
  it("打包布局：同级存在 daemon.js → 返回该入口", () => {
    const entry = resolveBundledDaemonEntry(PACKAGED, (p) =>
      p.endsWith(`/${BUNDLED_DAEMON_ENTRY_NAME}`),
    );
    expect(entry).toBe("/Applications/BotMaestro.app/Contents/Resources/harness/daemon.js");
    expect(BUNDLED_DAEMON_ENTRY_NAME).toBe("daemon.js");
  });

  it("dev / tsc 布局：同级没有 daemon.js → undefined（走 daemon 包默认解析）", () => {
    expect(resolveBundledDaemonEntry(DEV, () => false)).toBeUndefined();
  });

  it("只取当前入口所在目录，不硬编码 Resources 路径", () => {
    const entry = resolveBundledDaemonEntry(
      "/opt/elsewhere/harness/main.js",
      () => true,
    );
    expect(entry).toBe("/opt/elsewhere/harness/daemon.js");
  });

  it("拿不到进程入口（空串）→ undefined", () => {
    // 注意：显式传 undefined 会命中默认参数 → 回落到 process.argv[1]（vitest 里
    // 恰好是 tinypool 的 .../entry/daemon.js），故这里用空串表达「没有入口」，
    // 由 resolveBundledDaemonEntry 里的 !argv1 守卫兜住。
    expect(resolveBundledDaemonEntry("", () => true)).toBeUndefined();
  });
});
