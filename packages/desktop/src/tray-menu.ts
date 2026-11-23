/**
 * Win tray menu helpers (F-DESK-04) — no Electron runtime import,
 * so unit tests can run under plain Node/vitest.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Coarse Harness status shown in the Win tray menu (TECH §11.2). */
export type HarnessCoarseStatus = "running" | "exited";

export interface TrayMenuActions {
  showWindow: () => void;
  hideWindow: () => void;
  restartHarness: () => void;
  quit: () => void;
}

/** Minimal menu shape compatible with Electron `MenuItemConstructorOptions`. */
export interface TrayMenuItem {
  label?: string;
  type?: "normal" | "separator" | "submenu" | "checkbox" | "radio";
  enabled?: boolean;
  click?: () => void;
}

/**
 * Win tray is P1 (F-DESK-04). mac keeps the existing menu-bar app behavior;
 * Linux is out of scope for this milestone.
 */
export function isWinTrayEnabled(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "win32";
}

export function harnessStatusLabel(status: HarnessCoarseStatus): string {
  return status === "running" ? "Harness：运行中" : "Harness：已退出";
}

/** Pure menu template builder — unit-testable without a live Tray. */
export function buildTrayMenuTemplate(
  status: HarnessCoarseStatus,
  actions: TrayMenuActions,
): TrayMenuItem[] {
  return [
    {
      label: harnessStatusLabel(status),
      enabled: false,
    },
    { type: "separator" },
    {
      label: "显示主窗口",
      click: () => actions.showWindow(),
    },
    {
      label: "隐藏主窗口",
      click: () => actions.hideWindow(),
    },
    { type: "separator" },
    {
      label: "重启 Harness",
      click: () => {
        void actions.restartHarness();
      },
    },
    { type: "separator" },
    {
      label: "退出",
      click: () => actions.quit(),
    },
  ];
}

/** Resolve `assets/tray-icon.png` relative to compiled `dist/` or package root. */
export function resolveTrayIconPath(
  moduleDir = fileURLToPath(new URL(".", import.meta.url)),
): string {
  const candidates = [
    join(moduleDir, "..", "assets", "tray-icon.png"),
    join(moduleDir, "assets", "tray-icon.png"),
    join(dirname(moduleDir), "assets", "tray-icon.png"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0]!;
}
