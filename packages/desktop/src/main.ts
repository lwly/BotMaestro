import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  shell,
  type MessageBoxOptions,
} from "electron";
import { randomBytes } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileDefaults, resolveProfile } from "@botmaestro/protocol";
import {
  ensureGuiPath,
  findPortOccupierInfo,
  HarnessPortOccupiedError,
  HARNESS_EXIT_PORT_OCCUPIED,
  probeHarnessHealth,
  spawnHarness,
  stopHarness,
  waitForHealth,
} from "./harness-process.js";
import { registerDirectoryIpc } from "./ipc-directory.js";
import { makeSenderGuard } from "./ipc-guard.js";
import { registerSecretsIpc } from "./ipc-secrets.js";
import { buildAppMenu } from "./menu.js";
import {
  classifyPortOccupier,
  findPortOccupierPid,
  shouldAutoCleanOccupier,
  summarizeOccupierPath,
  type PortOccupierInfo,
} from "./port-occupier.js";
import { terminateStaleHarness } from "./port-recovery.js";
import { resolveDesktopProfile } from "./profile.js";
import { defaultHarnessUrl, resolveRuntimePaths } from "./paths.js";
import { SecretStore } from "./secret-store.js";
import {
  createAppTray,
  isWinTrayEnabled,
  type AppTray,
  type HarnessCoarseStatus,
} from "./tray.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

/**
 * 运行身份注入（dev 与打包版隔离）：
 * env BOTMAESTRO_PROFILE 显式指定 > app.isPackaged 推断（打包版 production、
 * 仓库直跑 dev）。写入 process.env 后，defaultHarnessUrl / spawnHarness 的
 * 端口兜底与 harness 子进程的 profile 默认值自动分流。
 */
const desktopProfile = resolveDesktopProfile(process.env, app.isPackaged);
process.env.BOTMAESTRO_PROFILE ??= desktopProfile;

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
/** 子进程以端口占用退出码（78）退出时置位，令 waitForHealth 立即中止。 */
let harnessPortOccupied = false;

const apiToken =
  process.env.BOTMAESTRO_API_TOKEN ?? randomBytes(32).toString("hex");

/**
 * 敏感 IPC（apiToken / secrets / 目录选择）只接受 harness 本机回环 origin
 * 的调用：渲染内容受 Agent 输出影响（Markdown 链接可被提示注入操控），
 * 外部或跳转后的页面不得触碰这些通道。
 */
const trustedHarnessOrigins = (): readonly string[] => {
  try {
    return [new URL(defaultHarnessUrl()).origin];
  } catch {
    return [];
  }
};
const senderGuard = makeSenderGuard(trustedHarnessOrigins);
ipcMain.handle("botmaestro:api-token", (event) => {
  senderGuard(event);
  return apiToken;
});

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
      join(
        app.getPath("userData"),
        // dev profile 独立密钥库，避免与打包版共用一份加密文件
        desktopProfile === "dev"
          ? "engine-secrets-dev.enc.json"
          : "engine-secrets.enc.json",
      ),
      {
        isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
        encryptString: (plain) => safeStorage.encryptString(plain),
        decryptString: (buf) => safeStorage.decryptString(buf),
      },
    );
    unregisterSecretsIpc = registerSecretsIpc(secretStore, senderGuard);
    unregisterDirectoryIpc = registerDirectoryIpc(dialog, senderGuard);

    const { Menu } = await import("electron");
    Menu.setApplicationMenu(buildAppMenu(() => mainWindow));

    try {
      await startHarnessAndWindow();
    } catch (err) {
      handleStartupError(err);
      return;
    }

    ensureTray();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void startHarnessAndWindow()
          .then(() => ensureTray())
          .catch((e) => {
            handleStartupError(e);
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

/**
 * 启动失败的统一出口：端口占用（HarnessPortOccupiedError）时保持应用存活，
 * 由退出处理器弹出的「端口被占用」指引等待用户处理；其余失败照旧退出。
 */
function handleStartupError(err: unknown): void {
  console.error(err);
  if (err instanceof HarnessPortOccupiedError) return;
  app.quit();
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
    harnessPortOccupied = false;
    harnessChild = spawnHarness({
      harnessEntry,
      uiDistDir,
      env: { ...secretEnv, BOTMAESTRO_API_TOKEN: apiToken },
    });
    setHarnessStatus("running");
    harnessChild.on("exit", (code, signal) => {
      void handleHarnessExit(code, signal, url);
    });
  }

  await waitForHealth({
    url,
    // 端口占用时子进程会以 78 立即退出：中止轮询，由调用方走专门分支
    shouldAbort: () => harnessPortOccupied && !harnessChild,
  });
  if (harnessPortOccupied && !harnessChild) {
    throw new HarnessPortOccupiedError(url);
  }
  return url;
}

/**
 * 子进程退出后的分流处理（TECH §11.2 的崩溃弹窗 + 端口占用可操作指引）：
 * - 退出码 0 且 /health 探活通过 → 端口上已有健康实例，静默复用（不弹窗）；
 * - 退出码 78 → 弹「端口被其他进程占用」指引（含占用者 PID/进程名）；
 * - 其他 → 常规「Harness 已退出」重启弹窗。
 */
async function handleHarnessExit(
  code: number | null,
  signal: NodeJS.Signals | null,
  url: string,
): Promise<void> {
  console.info(`Harness exited code=${code} signal=${signal}`);
  lastHarnessExit = `code=${code ?? "-"} signal=${signal ?? "-"}`;
  harnessChild = undefined;
  setHarnessStatus("exited");
  if (code === HARNESS_EXIT_PORT_OCCUPIED) harnessPortOccupied = true;
  if (stopping || appQuitting || restartInFlight) return;

  if (code === 0 && (await probeHarnessHealth(url))) {
    console.info(
      "Harness 子进程以退出码 0 退出且已有健康实例：静默复用现有实例，继续 waitForHealth",
    );
    setHarnessStatus("running");
    exitDialogCount = 0;
    return;
  }
  if (exitDialogCount >= MAX_CONSECUTIVE_EXIT_DIALOGS) return;
  exitDialogCount += 1;
  if (code === HARNESS_EXIT_PORT_OCCUPIED) {
    await notifyHarnessPortOccupied(url);
    return;
  }
  await notifyHarnessExited();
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

/** URL → Harness 端口（无显式端口时按 profile 分流默认值）。 */
function harnessPortFromUrl(url: string): number {
  return Number(new URL(url).port) || profileDefaults(resolveProfile()).port;
}

/** 已识别的端口占用者（PID + 分类结果）。 */
interface ResolvedOccupier {
  pid: number;
  info: PortOccupierInfo;
}

/** 查询端口占用者并做身份分类；查不到 PID 时返回 undefined。 */
function resolvePortOccupier(port: number): ResolvedOccupier | undefined {
  const pid = findPortOccupierPid(port);
  if (pid === undefined) return undefined;
  return { pid, info: classifyPortOccupier(pid) };
}

function portOccupiedDialogOptions(
  url: string,
  occupier?: ResolvedOccupier,
): MessageBoxOptions {
  // 端口兜底按 profile 分流（packaged→8799 / dev→8800）
  const port = harnessPortFromUrl(url);

  if (occupier?.info.kind === "botmaestro-harness") {
    // 自家残留：给出「一键结束并重试」的出口，而不是让用户手动找隐形进程
    const from = occupier.info.path
      ? `，来自 ${summarizeOccupierPath(occupier.info.path)}`
      : "";
    return {
      type: "warning",
      title: "BotMaestro",
      message: `检测到旧的 BotMaestro Harness 残留（PID ${occupier.pid}${from}）`,
      detail:
        `Harness 无法监听端口 ${port}：上述旧 Harness 子进程仍在占用端口` +
        `（常见于升级时旧版本未完全退出）。\n` +
        `点击「结束占用进程并重试」将自动结束该残留进程并重启 Harness。`,
      buttons: ["结束占用进程并重试", "取消"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    };
  }

  // foreign / unknown / 未识别：维持原有通用指引
  const occupierLabel = occupier
    ? `PID ${occupier.pid}（${occupier.info.kind === "foreign" ? occupier.info.path ?? "外部进程" : "身份未知的进程"}）`
    : undefined;
  const legacyLabel = occupier ? undefined : findPortOccupierInfo(port);
  const detail = occupierLabel
    ? `Harness 无法监听端口 ${port}（占用者：${occupierLabel}）。` +
      "请退出占用进程后，点击「重试」重新启动 Harness。"
    : legacyLabel
      ? `Harness 无法监听端口 ${port}（占用者：${legacyLabel}）。` +
        "请退出占用进程后，点击「重试」重新启动 Harness。"
      : `Harness 无法监听端口 ${port}，该端口被其他进程占用。` +
        `请退出占用进程（可用 lsof -iTCP:${port} -sTCP:LISTEN 查看）后，点击「重试」重新启动。`;
  return {
    type: "warning",
    title: "BotMaestro",
    message: `端口 ${port} 被其他进程占用`,
    detail,
    buttons: ["重试", "取消"],
    defaultId: 0,
    cancelId: 1,
  };
}

/**
 * 端口占用专用弹窗：可操作指引，而不是笼统的「Harness 已退出」。
 * - 占用者是废纸篓内的自家 harness 残留 → 不打扰用户，静默清理后继续启动
 *   （清理失败才回落到通用指引）；
 * - 其余自家 harness 残留 → 「结束占用进程并重试」一键结束；
 * - foreign / unknown / 未识别 → 原有「重试」指引；
 * - 一键结束失败 → 弹回原有通用指引。
 */
async function notifyHarnessPortOccupied(
  url: string,
  occupier?: ResolvedOccupier | null,
): Promise<void> {
  // occupier === null：强制通用指引（一键结束失败后的回落）；
  // 未传则现场识别占用者。
  const resolved =
    occupier === null
      ? undefined
      : (occupier ?? resolvePortOccupier(harnessPortFromUrl(url)));

  // 废纸篓残留（旧版 App 被删除后留下的孤儿 harness）：这类残渣与新实例
  // 无关，直接清理即可，不该让用户先确认。清理失败再回落到通用指引。
  if (resolved && shouldAutoCleanOccupier(resolved.info)) {
    console.info(
      `检测到废纸篓内的旧 Harness 残留（PID ${resolved.pid}），自动清理后继续启动`,
    );
    const cleaned = await terminateStaleHarness({
      pid: resolved.pid,
      port: harnessPortFromUrl(url),
      url,
    });
    if (cleaned) {
      await restartHarnessFromTray();
      return;
    }
    console.warn(`自动清理废纸篓残留失败（PID ${resolved.pid}），回落到通用指引`);
    await notifyHarnessPortOccupied(url, null);
    return;
  }

  const opts = portOccupiedDialogOptions(url, resolved);
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const { response } = win
    ? await dialog.showMessageBox(win, opts)
    : await dialog.showMessageBox(opts);
  if (response !== 0) return;

  if (resolved?.info.kind === "botmaestro-harness") {
    const released = await terminateStaleHarness({
      pid: resolved.pid,
      port: harnessPortFromUrl(url),
      url,
    });
    if (released) {
      await restartHarnessFromTray();
      return;
    }
    // 结束失败：弹回通用指引（重试按钮走常规重启路径）
    await notifyHarnessPortOccupied(url, null);
    return;
  }
  await restartHarnessFromTray();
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
    await spawnOrReuseHarness();
    // 重试可能发生在尚无窗口的启动阶段：统一走 startHarnessAndWindow
    // （已有窗口则 loadURL，否则创建窗口）。
    await startHarnessAndWindow();
    exitDialogCount = 0;
  } catch (err) {
    console.error("Failed to restart Harness:", err);
    setHarnessStatus("exited");
    if (err instanceof HarnessPortOccupiedError) {
      // 重启期间 restartInFlight=true，退出处理器不弹窗：由这里给出指引
      if (exitDialogCount < MAX_CONSECUTIVE_EXIT_DIALOGS) {
        exitDialogCount += 1;
        await notifyHarnessPortOccupied(defaultHarnessUrl());
      }
      return;
    }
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
      // preload 打包为单个 CJS（scripts/bundle-preload.mjs）：sandboxed preload
      // 只给受限 require（仅 electron），拆分模块必须内联；沙箱内渲染进程
      // 没有 Node 环境，workbench 被攻破时拿不到 fs/child_process。
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  attachWindowCloseToTray(mainWindow);

  // 新开窗口一律拦截：Electron 子窗口默认继承父窗口 preload，外部页面
  // 若在其中打开就能拿到 botmaestroDesktop（apiToken / secrets）。
  // http(s) 外链移交系统浏览器，其余协议直接拒绝。
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) {
      void shell.openExternal(targetUrl).catch(() => {});
    }
    return { action: "deny" };
  });

  // 主窗口禁止导航离开 harness origin（页面内链接跳转、注入的 location 改写）
  mainWindow.webContents.on("will-navigate", (event, navUrl) => {
    try {
      if (new URL(navUrl).origin === new URL(url).origin) return;
    } catch {
      /* 非法 URL 按不信任处理 */
    }
    event.preventDefault();
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}
