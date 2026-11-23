import {
  Menu,
  Tray,
  nativeImage,
  type BrowserWindow,
  type MenuItemConstructorOptions,
  type NativeImage,
} from "electron";
import { existsSync } from "node:fs";
import {
  buildTrayMenuTemplate,
  isWinTrayEnabled,
  resolveTrayIconPath,
  type HarnessCoarseStatus,
} from "./tray-menu.js";

export type { HarnessCoarseStatus } from "./tray-menu.js";
export {
  buildTrayMenuTemplate,
  harnessStatusLabel,
  isWinTrayEnabled,
  resolveTrayIconPath,
} from "./tray-menu.js";

export interface CreateAppTrayOptions {
  getMainWindow: () => BrowserWindow | null;
  getHarnessStatus: () => HarnessCoarseStatus;
  onRestartHarness: () => void | Promise<void>;
  onQuit: () => void;
  /** Override platform (tests). Default: `process.platform`. */
  platform?: NodeJS.Platform;
  /** Icon path override (tests / packaging). */
  iconPath?: string;
}

export interface AppTray {
  setHarnessStatus(status: HarnessCoarseStatus): void;
  destroy(): void;
}

export function loadTrayIcon(iconPath?: string): NativeImage {
  const path = iconPath ?? resolveTrayIconPath();
  if (existsSync(path)) {
    const img = nativeImage.createFromPath(path);
    if (!img.isEmpty()) return img;
  }
  // Fallback: 16×16 teal square so Tray still constructs without assets.
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    buf[i * 4] = 32;
    buf[i * 4 + 1] = 160;
    buf[i * 4 + 2] = 140;
    buf[i * 4 + 3] = 255;
  }
  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

/**
 * Creates the Windows system tray. Returns `null` on non-Win platforms
 * (callers should keep mac menu-bar behavior unchanged).
 */
export function createAppTray(options: CreateAppTrayOptions): AppTray | null {
  const platform = options.platform ?? process.platform;
  if (!isWinTrayEnabled(platform)) return null;

  let status = options.getHarnessStatus();
  const tray = new Tray(loadTrayIcon(options.iconPath));
  tray.setToolTip("BotMaestro");

  const rebuild = (): void => {
    const menu = Menu.buildFromTemplate(
      buildTrayMenuTemplate(status, {
        showWindow: () => {
          const w = options.getMainWindow();
          if (!w) return;
          if (w.isMinimized()) w.restore();
          w.show();
          w.focus();
        },
        hideWindow: () => {
          options.getMainWindow()?.hide();
        },
        restartHarness: () => options.onRestartHarness(),
        quit: () => options.onQuit(),
      }) as MenuItemConstructorOptions[],
    );
    tray.setContextMenu(menu);
  };

  rebuild();

  tray.on("double-click", () => {
    const w = options.getMainWindow();
    if (!w) return;
    if (w.isVisible()) {
      w.hide();
    } else {
      if (w.isMinimized()) w.restore();
      w.show();
      w.focus();
    }
  });

  return {
    setHarnessStatus(next: HarnessCoarseStatus): void {
      status = next;
      tray.setToolTip(
        next === "running"
          ? "BotMaestro — Harness 运行中"
          : "BotMaestro — Harness 已退出",
      );
      rebuild();
    },
    destroy(): void {
      tray.destroy();
    },
  };
}
