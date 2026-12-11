import { describe, expect, it } from "vitest";
import {
  classifyPortOccupier,
  findPortOccupierPid,
  isTrashedPath,
  shouldAutoCleanOccupier,
  summarizeOccupierPath,
  type OccupierDeps,
  type PortOccupierInfo,
} from "../src/port-occupier.js";

const HOME = "/Users/demo";

function depsWith(
  overrides: Partial<OccupierDeps> = {},
  options: { homeDir?: string } = {},
): OccupierDeps {
  return {
    lsofListenOut: () => "",
    lsofFilePathOut: () => "",
    psCommandOut: () => "",
    homeDir: options.homeDir ?? HOME,
    ...overrides,
  };
}

/** 模拟 `lsof -Fn` 输出。 */
function fnOut(path: string): string {
  return `p1234\ncwd 1\tn${path}\nn${path}\n`;
}

describe("classifyPortOccupier", () => {
  it("打包版残留（cwd 命中 Resources/harness）→ botmaestro-harness", () => {
    const deps = depsWith({
      lsofFilePathOut: (_pid, fd) =>
        fd === "cwd"
          ? fnOut("/Applications/BotMaestro.app/Contents/Resources/harness")
          : "",
    });
    expect(classifyPortOccupier(1234, deps)).toEqual({
      kind: "botmaestro-harness",
      pid: 1234,
      path: "/Applications/BotMaestro.app/Contents/Resources/harness",
      evidence: "cwd",
    });
  });

  it("废纸篓残留（~/.Trash 下旧版本）→ botmaestro-harness", () => {
    const deps = depsWith({
      lsofFilePathOut: () =>
        fnOut(`${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness`),
    });
    const info = classifyPortOccupier(2000, deps);
    expect(info.kind).toBe("botmaestro-harness");
    expect(info.path).toBe(`${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness`);
  });

  it("dev 场景（仓库 packages/harness 路径）→ botmaestro-harness", () => {
    const deps = depsWith({
      lsofFilePathOut: () => fnOut("/Users/lwl/work/project/bot/packages/harness/dist"),
    });
    expect(classifyPortOccupier(3000, deps).kind).toBe("botmaestro-harness");
  });

  it("cwd 拿不到时回退 txt 路径判定", () => {
    const deps = depsWith({
      lsofFilePathOut: (_pid, fd) =>
        fd === "cwd" ? "" : fnOut(`${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness`),
    });
    const info = classifyPortOccupier(4000, deps);
    expect(info.kind).toBe("botmaestro-harness");
    expect(info.evidence).toBe("txt");
  });

  it("路径证据缺失但 cmdline 命中 harness 特征 → botmaestro-harness", () => {
    const deps = depsWith({
      psCommandOut: () =>
        `node /Applications/BotMaestro.app/Contents/Resources/harness/main.js`,
    });
    const info = classifyPortOccupier(5000, deps);
    expect(info.kind).toBe("botmaestro-harness");
    expect(info.evidence).toBe("cmdline");
  });

  it("外部进程（python，路径未命中）→ foreign", () => {
    const deps = depsWith({
      lsofFilePathOut: () => fnOut("/Users/demo/some-project"),
      psCommandOut: () => "python3 -m http.server 8799",
    });
    expect(classifyPortOccupier(6000, deps)).toEqual({
      kind: "foreign",
      pid: 6000,
      path: "/Users/demo/some-project",
      evidence: "cwd",
    });
  });

  it("普通 node 命令名不会误判为自家进程 → foreign", () => {
    const deps = depsWith({
      lsofFilePathOut: () => fnOut("/usr/local/lib/node_modules"),
      psCommandOut: () => "node /some/other/server.js",
    });
    expect(classifyPortOccupier(7000, deps).kind).toBe("foreign");
  });

  it("lsof 空输出（沙箱/权限受限）→ unknown，绝不误判", () => {
    const deps = depsWith({
      lsofFilePathOut: () => "",
      psCommandOut: () => "node",
    });
    expect(classifyPortOccupier(8000, deps)).toEqual({
      kind: "unknown",
      pid: 8000,
    });
  });

  it("lsof / ps 全部失败 → unknown", () => {
    expect(classifyPortOccupier(9000, depsWith())).toEqual({
      kind: "unknown",
      pid: 9000,
    });
  });

  it("路径是已删除目录（lsof (deleted) 标记）仍按剩余路径判定", () => {
    const deps = depsWith({
      lsofFilePathOut: () =>
        fnOut("/Applications/BotMaestro.app/Contents/Resources/harness (deleted)"),
    });
    const info = classifyPortOccupier(9100, deps);
    expect(info.kind).toBe("botmaestro-harness");
    expect(info.path).toBe("/Applications/BotMaestro.app/Contents/Resources/harness");
  });
});

describe("findPortOccupierPid", () => {
  it("解析 lsof LISTEN 输出的第一行 PID", () => {
    const deps = depsWith({
      lsofListenOut: () =>
        "COMMAND   PID USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME\n" +
        "node    12345  demo   18u  IPv4 0xdeadbeef      0t0  TCP *:8799 (LISTEN)\n",
    });
    expect(findPortOccupierPid(8799, deps)).toBe(12345);
  });

  it("无监听者 / 空输出 → undefined", () => {
    expect(findPortOccupierPid(8799, depsWith())).toBeUndefined();
  });
});

describe("summarizeOccupierPath", () => {
  it("家目录折叠为 ~", () => {
    expect(summarizeOccupierPath("/Users/demo/work/x", HOME)).toBe("~/work/x");
  });

  it("~/.Trash 开头特别注明「已删除的旧版本残留」", () => {
    const summary = summarizeOccupierPath(
      `${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness`,
      HOME,
    );
    expect(summary).toBe(
      "~/.Trash/BotMaestro.app/Contents/Resources/harness（已删除的旧版本残留）",
    );
  });

  it("过长路径截断保留尾部", () => {
    const long = `/Users/demo/${"a".repeat(120)}`;
    const summary = summarizeOccupierPath(long, HOME);
    expect(summary.length).toBeLessThanOrEqual(80);
    expect(summary.startsWith("…")).toBe(true);
    expect(summary.endsWith("残留")).toBe(false);
  });
});

describe("isTrashedPath", () => {
  it("家目录下的 ~/.Trash 路径 → true", () => {
    expect(
      isTrashedPath(`${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness`, HOME),
    ).toBe(true);
  });

  it("家目录缺失时已是 /.Trash 写法 → true", () => {
    expect(isTrashedPath("/.Trash/BotMaestro.app", "")).toBe(true);
  });

  it("/Applications 与家目录其他目录 → false", () => {
    expect(isTrashedPath("/Applications/BotMaestro.app/Contents/Resources/harness", HOME)).toBe(
      false,
    );
    expect(isTrashedPath(`${HOME}/.Trashcan/x`, HOME)).toBe(false);
    expect(isTrashedPath(`${HOME}/work/x`, HOME)).toBe(false);
  });
});

describe("shouldAutoCleanOccupier", () => {
  const trashedInfo: PortOccupierInfo = {
    kind: "botmaestro-harness",
    pid: 21646,
    path: `${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness`,
    evidence: "cwd",
  };

  it("废纸篓内的自家 harness 残留（cwd 证据）→ 自动清理，不弹窗", () => {
    expect(shouldAutoCleanOccupier(trashedInfo, HOME)).toBe(true);
  });

  it("废纸篓残留但证据来自 txt → 同样自动清理", () => {
    expect(
      shouldAutoCleanOccupier(
        { ...trashedInfo, evidence: "txt" },
        HOME,
      ),
    ).toBe(true);
  });

  it("非废纸篓的自家 harness（可能是在跑的新实例）→ 保持弹窗确认", () => {
    expect(
      shouldAutoCleanOccupier(
        {
          kind: "botmaestro-harness",
          pid: 3000,
          path: "/Applications/BotMaestro.app/Contents/Resources/harness",
          evidence: "cwd",
        },
        HOME,
      ),
    ).toBe(false);
  });

  it("只有 cmdline 证据（Trash 字样不足为凭）→ 保持弹窗确认", () => {
    expect(
      shouldAutoCleanOccupier(
        {
          kind: "botmaestro-harness",
          pid: 4000,
          path: `node ${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness/main.js`,
          evidence: "cmdline",
        },
        HOME,
      ),
    ).toBe(false);
  });

  it("foreign / unknown / 无路径 → 一律不自动清理", () => {
    expect(
      shouldAutoCleanOccupier({ kind: "foreign", pid: 5000, path: `${HOME}/.Trash/x`, evidence: "cwd" }, HOME),
    ).toBe(false);
    expect(shouldAutoCleanOccupier({ kind: "unknown", pid: 6000 }, HOME)).toBe(false);
    expect(
      shouldAutoCleanOccupier({ kind: "botmaestro-harness", pid: 7000, evidence: "cwd" }, HOME),
    ).toBe(false);
  });

  it("端到端：从真实 lsof 证据分类后判定为自动清理", () => {
    const deps = depsWith({
      lsofFilePathOut: (_pid, fd) =>
        fd === "cwd" ? fnOut(`${HOME}/.Trash/BotMaestro.app/Contents/Resources/harness`) : "",
    });
    const info = classifyPortOccupier(21646, deps);
    expect(info.kind).toBe("botmaestro-harness");
    expect(shouldAutoCleanOccupier(info, HOME)).toBe(true);
  });
});
