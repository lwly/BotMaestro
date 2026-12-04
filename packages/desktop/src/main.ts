import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  type MessageBoxOptions,
} from "electron";
import { randomBytes } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ensureGuiPath,
  spawnHarness,
  stopHarness,
  waitForHealth,
} from "./harness-process.js";
import { registerDirectoryIpc } from "./ipc-directory.js";
import { registerSecretsIpc } from "./ipc-secrets.js";
import { buildAppMenu } from "./menu.js";
import { defaultHarnessUrl, resolveRuntimePaths } from "./paths.js";
import { SecretStore } from "./secret-store.js";
import {
  createAppTray,
  isWinTrayEnabled,
  type AppTray,
  type HarnessCoarseStatus,
} from "./tray.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

let mainWindow: BrowserWindow | null = null;
let harnessChild: ChildProcess | undefined;
let stopping = false;
let secretStore: SecretStore | undefined;
let unregisterSecretsIpc: (() => void) | undefined;
let unregisterDirectoryIpc: (() => void) | undefined;
/** True when the user chose Quit (tray / menu); allows Win close-to-tray. */
let appQuitting = false;
let appTray: AppTray | null = null;
let harnessStatus: HarnessCoarseStatus = "exited";
/** 重启流程进行中：期间子进程再退出不再弹窗（由重启结果统一反馈）。 */
let restartInFlight = false;
/** 连续退出弹窗计数（重启成功后清零），防崩溃循环刷屏。 */
let exitDialogCount = 0;
const MAX_CONSECUTIVE_EXIT_DIALOGS = 3;
/** 最近一次子进程退出原因，用于失败弹窗透出。 */
let lastHarnessExit = "";

const apiToken =
  process.env.BOTMAESTRO_API_TOKEN ?? randomBytes(32).toString("hex");
ipcMain.handle("botmaestro:api-token", () => apiToken);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    focusMainWindow();
  });

  void app.whenReady().then(async () => {
    // GUI 启动不继承 shell PATH：先补全（node / 引擎 CLI 探测都依赖它）
    ensureGuiPath();
    secretStore = new SecretStore(
      join(app.getPath("userData"), "engine-secrets.enc.json"),
      {
        isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
        encryptString: (plain) => safeStorage.encryptString(plain),
        decryptString: (buf) => safeStorage.decryptString(buf),
      },
    );
    unregisterSecretsIpc = registerSecretsIpc(secretStore);
    unregisterDirectoryIpc = registerDirectoryIpc(dialog);

    const { Menu } = await import("electron");
    Menu.setApplicationMenu(buildAppMenu(() => mainWindow));

    try {
      await startHarnessAndWindow();
    } catch (err) {
      console.error(err);
      app.quit();
      return;
    }

    ensureTray();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void startHarnessAndWindow()
          .then(() => ensureTray())
          .catch((e) => {
            console.error(e);
            app.quit();
          });
      } else {
        focusMainWindow();
      }
    });
  });
}

app.on("window-all-closed", () => {
  // Win tray keeps the process alive after the window is hidden/closed-to-tray.
  if (process.platform === "darwin") return;
  if (isWinTrayEnabled() && appTray && !appQuitting) return;
  app.quit();
});

app.on("before-quit", (event) => {
  appQuitting = true;
  if (stopping) return;
  if (!harnessChild || harnessChild.exitCode !== null) {
    unregisterSecretsIpc?.();
    unregisterDirectoryIpc?.();
    return;
  }
  event.preventDefault();
  stopping = true;
  void stopHarness(harnessChild).finally(() => {
    harnessChild = undefined;
    unregisterSecretsIpc?.();
    unregisterDirectoryIpc?.();
    setHarnessStatus("exited");
    app.quit();
  });
});

app.on("will-quit", () => {
  appTray?.destroy();
  appTray = null;
});

function setHarnessStatus(status: HarnessCoarseStatus): void {
  harnessStatus = status;
  appTray?.setHarnessStatus(status);
}

function focusMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function ensureTray(): void {
  if (appTray || !isWinTrayEnabled()) return;
  appTray = createAppTray({
    getMainWindow: () => mainWindow,
    getHarnessStatus: () => harnessStatus,
    onRestartHarness: () => {
      void restartHarnessFromTray();
    },
    onQuit: () => {
      appQuitting = true;
      app.quit();
    },
  });
  appTray?.setHarnessStatus(harnessStatus);
}

function attachWindowCloseToTray(win: BrowserWindow): void {
  if (!isWinTrayEnabled()) return;
  win.on("close", (event) => {
    if (appQuitting || stopping) return;
    event.preventDefault();
    win.hide();
  });
  win.on("minimize", () => {
    if (appQuitting) return;
    win.hide();
  });
}

async function spawnOrReuseHarness(): Promise<string> {
  const url = defaultHarnessUrl();
  const { harnessEntry, uiDistDir } = resolveRuntimePaths({
    resourcesPath: process.resourcesPath,
  });

  const secretEnv = secretStore?.loadEnv() ?? {};

  if (!harnessChild || harnessChild.exitCode !== null) {
    console.info(`Spawning Harness: ${harnessEntry}`);
    harnessChild = spawnHarness({
      harnessEntry,
      uiDistDir,
      env: { ...secretEnv, BOTMAESTRO_API_TOKEN: apiToken },
    });
    setHarnessStatus("running");
    harnessChild.on("exit", (code, signal) => {
      console.info(`Harness exited code=${code} signal=${signal}`);
      lastHarnessExit = `code=${code ?? "-"} signal=${signal ?? "-"}`;
      harnessChild = undefined;
      setHarnessStatus("exited");
      if (
        !stopping &&
        !appQuitting &&
        !restartInFlight &&
        exitDialogCount < MAX_CONSECUTIVE_EXIT_DIALOGS
      ) {
        exitDialogCount += 1;
        void notifyHarnessExited();
      }
    });
  }

  await waitForHealth({ url });
  return url;
}

function harnessExitDialogOptions(forTray: boolean): MessageBoxOptions {
  return forTray
    ? {
        type: "warning",
        title: "BotMaestro",
        message: "Harness 已退出",
        detail: "可从托盘菜单或下方按钮一键重启子进程。",
        buttons: ["重启 Harness", "稍后"],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      }
    : {
        type: "warning",
        title: "BotMaestro",
        message: "Harness 已退出",
        detail: "是否立即重启 Harness 子进程？",
        buttons: ["重启", "取消"],
        defaultId: 0,
        cancelId: 1,
      };
}

async function notifyHarnessExited(): Promise<void> {
  // Tray already shows 「已退出」; offer one-click restart (TECH §11.2).
  const forTray = isWinTrayEnabled() && !!appTray;
  const opts = harnessExitDialogOptions(forTray);
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const { response } = win
    ? await dialog.showMessageBox(win, opts)
    : await dialog.showMessageBox(opts);
  if (response === 0) {
    await restartHarnessFromTray();
  }
}

async function restartHarnessFromTray(): Promise<void> {
  if (stopping || restartInFlight) return;
  restartInFlight = true;
  try {
    await stopHarness(harnessChild);
    harnessChild = undefined;
    setHarnessStatus("exited");
    const url = await spawnOrReuseHarness();
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(url);
    }
    exitDialogCount = 0;
  } catch (err) {
    console.error("Failed to restart Harness:", err);
    setHarnessStatus("exited");
    const detail = err instanceof Error ? err.message : String(err);
    await dialog.showMessageBox({
      type: "error",
      title: "BotMaestro",
      message: "重启 Harness 失败",
      detail: lastHarnessExit
        ? `${detail}\n\n子进程上次退出：${lastHarnessExit}`
        : detail,
    });
  } finally {
    restartInFlight = false;
  }
}

async function startHarnessAndWindow(): Promise<void> {
  const url = await spawnOrReuseHarness();

  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(url);
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: {
      // Electron 要求 ESM preload 使用 .mjs 扩展名（build 脚本会把 dist/preload.js 重命名）
      preload: join(__dirname, "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  attachWindowCloseToTray(mainWindow);

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}
