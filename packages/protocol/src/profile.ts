/**
 * 运行身份（profile）解析（dev 与打包版隔离，TECH v0.8 §config）：
 * - production：打包版（DMG/Electron）。port 8799、dataDir ~/.botmaestro、relay 8790 ——
 *   与历史行为逐值一致，用户数据零迁移、手机端配对不受影响。
 * - dev：仓库直跑（pnpm dev / tsx / 独立 node 直跑）。port 8800、dataDir ~/.botmaestro-dev、
 *   relay 8791，与打包版互不干扰。
 *
 * 判定来源：env `BOTMAESTRO_PROFILE` ∈ production | dev。
 * - 未设置时默认 dev（独立 node 直跑属开发场景，避免误写生产数据）；
 * - 打包版由 desktop 按 `app.isPackaged` 显式注入 production；
 * - 显式 env 优先级最高（用户手动指定时仍然生效）。
 */
import { homedir } from "node:os";
import { join } from "node:path";

export type BotmaestroProfile = "production" | "dev";

/** profile 判定 env 键。 */
export const BOTMAESTRO_PROFILE_ENV = "BOTMAESTRO_PROFILE";

/** 数据目录覆盖 env 键（优先级高于 profile 默认值）。 */
export const BOTMAESTRO_DATA_DIR_ENV = "BOTMAESTRO_DATA_DIR";

/** 从原始字符串解析 profile；无法识别时返回 undefined。 */
export function parseProfile(raw: string | undefined | null): BotmaestroProfile | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === "production" || value === "prod") return "production";
  if (value === "dev" || value === "development") return "dev";
  return undefined;
}

/**
 * 解析运行 profile：显式 env > 默认 dev。
 * env 为运行时注入（desktop 打包版注入 production），未设置时按开发场景处理。
 */
export function resolveProfile(env: NodeJS.ProcessEnv = process.env): BotmaestroProfile {
  return parseProfile(env[BOTMAESTRO_PROFILE_ENV]) ?? "dev";
}

/** 单个 profile 的默认运行参数。 */
export interface ProfileDefaults {
  /** Harness HTTP 端口。 */
  port: number;
  /** Harness 数据目录（settings/api-token/relay 凭据等全部从此派生）。 */
  dataDir: string;
  /** relay-server 默认端口。 */
  relayPort: number;
  /** Harness 默认连接的云端中转 WSS 地址。 */
  relayUrl: string;
  /** mock 同步云端根目录（多 dataDir 共享的假云端）。 */
  syncMockDir: string;
}

/**
 * profile → 默认运行参数。production 与历史行为逐值一致；
 * dev 全部换成 `-dev` 后缀，杜绝与打包版互相读写。
 */
export function profileDefaults(
  profile: BotmaestroProfile,
  home: string = homedir(),
): ProfileDefaults {
  if (profile === "production") {
    return {
      port: 8799,
      dataDir: join(home, ".botmaestro"),
      relayPort: 8790,
      relayUrl: "ws://127.0.0.1:8790/ws",
      syncMockDir: join(home, ".botmaestro-sync-mock"),
    };
  }
  return {
    port: 8800,
    dataDir: join(home, ".botmaestro-dev"),
    relayPort: 8791,
    relayUrl: "ws://127.0.0.1:8791/ws",
    syncMockDir: join(home, ".botmaestro-dev-sync-mock"),
  };
}

/**
 * 解析数据目录：显式 `BOTMAESTRO_DATA_DIR` > profile 默认值。
 * daemon socket、relay 凭据、手机设备表等一切派生路径统一从这里出发，
 * 不允许各模块硬编码 `~/.botmaestro`。
 */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env[BOTMAESTRO_DATA_DIR_ENV]?.trim();
  if (fromEnv) return fromEnv;
  return profileDefaults(resolveProfile(env)).dataDir;
}
