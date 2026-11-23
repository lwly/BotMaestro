import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  buildTrayMenuTemplate,
  harnessStatusLabel,
  isWinTrayEnabled,
  resolveTrayIconPath,
} from "../src/tray-menu.js";

describe("isWinTrayEnabled", () => {
  it("enables only on win32", () => {
    expect(isWinTrayEnabled("win32")).toBe(true);
    expect(isWinTrayEnabled("darwin")).toBe(false);
    expect(isWinTrayEnabled("linux")).toBe(false);
  });
});

describe("harnessStatusLabel", () => {
  it("maps coarse statuses", () => {
    expect(harnessStatusLabel("running")).toBe("Harness：运行中");
    expect(harnessStatusLabel("exited")).toBe("Harness：已退出");
  });
});

describe("buildTrayMenuTemplate", () => {
  it("includes status, show/hide, restart, quit", () => {
    const actions = {
      showWindow: vi.fn(),
      hideWindow: vi.fn(),
      restartHarness: vi.fn(),
      quit: vi.fn(),
    };
    const items = buildTrayMenuTemplate("running", actions);
    const labels = items
      .map((i) => i.label)
      .filter((l): l is string => typeof l === "string");

    expect(labels[0]).toBe("Harness：运行中");
    expect(labels).toContain("显示主窗口");
    expect(labels).toContain("隐藏主窗口");
    expect(labels).toContain("重启 Harness");
    expect(labels).toContain("退出");

    expect(items[0]?.enabled).toBe(false);

    items.find((i) => i.label === "显示主窗口")?.click?.();
    items.find((i) => i.label === "隐藏主窗口")?.click?.();
    items.find((i) => i.label === "重启 Harness")?.click?.();
    items.find((i) => i.label === "退出")?.click?.();

    expect(actions.showWindow).toHaveBeenCalledOnce();
    expect(actions.hideWindow).toHaveBeenCalledOnce();
    expect(actions.restartHarness).toHaveBeenCalledOnce();
    expect(actions.quit).toHaveBeenCalledOnce();
  });

  it("reflects exited status in the disabled header", () => {
    const items = buildTrayMenuTemplate("exited", {
      showWindow: () => undefined,
      hideWindow: () => undefined,
      restartHarness: () => undefined,
      quit: () => undefined,
    });
    expect(items[0]).toMatchObject({
      label: "Harness：已退出",
      enabled: false,
    });
  });
});

describe("resolveTrayIconPath", () => {
  it("finds package assets/tray-icon.png from dist-like dir", () => {
    const desktopRoot = join(
      fileURLToPath(new URL(".", import.meta.url)),
      "..",
    );
    const path = resolveTrayIconPath(join(desktopRoot, "dist"));
    expect(path.endsWith(join("assets", "tray-icon.png"))).toBe(true);
    expect(existsSync(path)).toBe(true);
  });
});
