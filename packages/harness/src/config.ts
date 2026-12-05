import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  profileDefaults,
  resolveProfile,
  type BotmaestroProfile,
  type Settings,
} from "@botmaestro/protocol";

const harnessPkgRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");
export const HARNESS_VERSION = "0.0.1";

export interface HarnessConfig extends Settings {
  /** 运行身份（production=打包版 / dev=仓库直跑）；决定端口与数据目录默认值。 */
  profile: BotmaestroProfile;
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
  /**
   * 父进程死亡自动退出（防孤儿占端口）开关；默认开启，
   * env BOTMAESTRO_PARENT_WATCH=false/0 显式关闭（测试/特殊场景）。
   * server 启动成功后每 3s 探测 process.ppid，变化即走优雅退出。
   */
  parentWatchEnabled: boolean;
}

/** 测试注入用：显式 home 下的 profile 默认值（避免测试读到真实用户目录）。 */
export function profileDefaultsFor(
  profile: BotmaestroProfile,
  home: string = homedir(),
): ReturnType<typeof profileDefaults> {
  return profileDefaults(profile, home);
}

export function loadConfig(
  overrides: Partial<HarnessConfig> = {},
): HarnessConfig {
  // env BOTMAESTRO_PROFILE 显式指定 > 默认 dev（独立 node 直跑属开发场景）
  const profile =
    overrides.profile ??
    (process.env.BOTMAESTRO_PROFILE?.trim()
      ? resolveProfile(process.env)
      : "dev");
  const defaults = profileDefaults(profile);

  // 端口：显式 env > overrides > profile 默认（production 8799 / dev 8800）
  const port = envInt("BOTMAESTRO_PORT", defaults.port);
  const host = process.env.BOTMAESTRO_HOST ?? "127.0.0.1";
  const dataDir =
    process.env.BOTMAESTRO_DATA_DIR ??
    overrides.dataDir ??
    defaults.dataDir;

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
    defaults.syncMockDir;
  const syncBaseUrl =
    process.env.BOTMAESTRO_SYNC_BASE_URL ?? overrides.syncBaseUrl;

  const relayEnabled =
    overrides.relayEnabled ??
    (process.env.BOTMAESTRO_RELAY_ENABLED ?? "true") !== "false";
  const relayUrl =
    process.env.BOTMAESTRO_RELAY_URL ??
    overrides.relayUrl ??
    defaults.relayUrl;
  const relayDeviceName =
    process.env.BOTMAESTRO_RELAY_DEVICE_NAME ??
    overrides.relayDeviceName ??
    hostname();
  const apiToken = process.env.BOTMAESTRO_API_TOKEN ?? overrides.apiToken ?? "";

  // 防孤儿开关：默认开启；显式 "false" / "0"（不区分大小写、容忍空白）关闭
  const parentWatchRaw = (overrides.parentWatchEnabled ??
    process.env.BOTMAESTRO_PARENT_WATCH ??
    "true") as string | boolean;
  const parentWatchEnabled =
    typeof parentWatchRaw === "boolean"
      ? parentWatchRaw
      : !["false", "0"].includes(parentWatchRaw.trim().toLowerCase());

  return {
    profile,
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
    parentWatchEnabled,
    ...overrides,
  };
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}
