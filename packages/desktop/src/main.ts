import { app, BrowserWindow, safeStorage } from "electron";
import type { ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  spawnHarness,
  stopHarness,
  waitForHealth,
} from "./harness-process.js";
import { registerSecretsIpc } from "./ipc-secrets.js";
import { buildAppMenu } from "./menu.js";
import { defaultHarnessUrl, resolveRuntimePaths } from "./paths.js";
import { SecretStore } from "./secret-store.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

let mainWindow: BrowserWindow | null = null;
let harnessChild: ChildProcess | undefined;
let stopping = false;
let secretStore: SecretStore | undefined;
let unregisterSecretsIpc: (() => void) | undefined;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    focusMainWindow();
  });

  void app.whenReady().then(async () => {
    secretStore = new SecretStore(
      join(app.getPath("userData"), "engine-secrets.enc.json"),
      {
        isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
        encryptString: (plain) => safeStorage.encryptString(plain),
        decryptString: (buf) => safeStorage.decryptString(buf),
      },
    );
    unregisterSecretsIpc = registerSecretsIpc(secretStore);

    const { Menu } = await import("electron");
    Menu.setApplicationMenu(buildAppMenu(() => mainWindow));

    try {
      await startHarnessAndWindow();
    } catch (err) {
      console.error(err);
      app.quit();
      return;
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void startHarnessAndWindow().catch((e) => {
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
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (stopping) return;
  if (!harnessChild || harnessChild.exitCode !== null) {
    unregisterSecretsIpc?.();
    return;
  }
  event.preventDefault();
  stopping = true;
  void stopHarness(harnessChild).finally(() => {
    harnessChild = undefined;
    unregisterSecretsIpc?.();
    app.quit();
  });
});

function focusMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function startHarnessAndWindow(): Promise<void> {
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
      env: secretEnv,
    });
    harnessChild.on("exit", (code, signal) => {
      console.info(`Harness exited code=${code} signal=${signal}`);
      // P1 (F-DESK-04 / TECH §11.2): tray or dialog + one-click restart.
    });
  }

  await waitForHealth({ url });

  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(url);
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}
