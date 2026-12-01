import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Settings } from "@botmaestro/protocol";

const harnessPkgRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");

export const HARNESS_VERSION = "0.0.1";

export interface HarnessConfig extends Settings {
  dataDir: string;
  uiDistDir: string;
  /** OQ-12：mock = 本机共享目录；remote 预留 baseUrl。 */
  syncMode: "mock" | "remote";
  /** 多 dataDir 共用的 mock 云端根目录。 */
  syncMockDir: string;
  syncBaseUrl?: string;
  /**
   * 远程指挥（手机端）开关；默认开启，env BOTMAESTRO_RELAY_ENABLED=false 显式关闭。
   * 未连接 relay-server 时客户端按退避静默重连，不影响本地功能。
   */
  relayEnabled: boolean;
  /** 云端中转 WSS 地址；env BOTMAESTRO_RELAY_URL。 */
  relayUrl: string;
  /** 在手机端/云端展示的设备名；默认主机名。 */
  relayDeviceName: string;
  /**
   * 本机 API 令牌。浏览器跨站请求带不上这个头，用来挡住 CSRF。
   * 空字符串只用于测试；`main` 在未设置时会生成并写入 dataDir/api-token。
   */
  apiToken: string;
}

const defaultDataDir = join(homedir(), ".botmaestro");

export function loadConfig(
  overrides: Partial<HarnessConfig> = {},
): HarnessConfig {
  const port = envInt("BOTMAESTRO_PORT", 8799);
  const host = process.env.BOTMAESTRO_HOST ?? "127.0.0.1";
  const dataDir =
    process.env.BOTMAESTRO_DATA_DIR ??
    overrides.dataDir ??
    defaultDataDir;

  const uiDistDir =
    process.env.BOTMAESTRO_UI_DIST ??
    overrides.uiDistDir ??
    join(dirname(harnessPkgRoot), "ui", "dist");

  const syncMode =
    overrides.syncMode ??
    (process.env.BOTMAESTRO_SYNC_MODE === "remote" ? "remote" : "mock");
  const syncMockDir =
    process.env.BOTMAESTRO_SYNC_MOCK_DIR ??
    overrides.syncMockDir ??
    join(homedir(), ".botmaestro-sync-mock");
  const syncBaseUrl =
    process.env.BOTMAESTRO_SYNC_BASE_URL ?? overrides.syncBaseUrl;

  const relayEnabled =
    overrides.relayEnabled ??
    (process.env.BOTMAESTRO_RELAY_ENABLED ?? "true") !== "false";
  const relayUrl =
    process.env.BOTMAESTRO_RELAY_URL ??
    overrides.relayUrl ??
    "ws://127.0.0.1:8790/ws";
  const relayDeviceName =
    process.env.BOTMAESTRO_RELAY_DEVICE_NAME ??
    overrides.relayDeviceName ??
    hostname();
  const apiToken = process.env.BOTMAESTRO_API_TOKEN ?? overrides.apiToken ?? "";

  return {
    host,
    port,
    dataDir,
    uiDistDir,
    maxGlobalActiveTurns: 8,
    approvalTimeoutMs: 300_000,
    logLevel: (process.env.BOTMAESTRO_LOG_LEVEL as Settings["logLevel"]) ?? "info",
    serveUi: process.env.BOTMAESTRO_SERVE_UI !== "false",
    syncMode,
    syncMockDir,
    syncBaseUrl,
    relayEnabled,
    relayUrl,
    relayDeviceName,
    apiToken,
    ...overrides,
  };
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}