import { homedir } from "node:os";
import { join } from "node:path";
import type { Settings } from "@botmaestro/protocol";

export const HARNESS_VERSION = "0.0.1";

export interface HarnessConfig extends Settings {
  dataDir: string;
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

  return {
    host,
    port,
    dataDir,
    maxGlobalActiveTurns: 8,
    approvalTimeoutMs: 300_000,
    logLevel: (process.env.BOTMAESTRO_LOG_LEVEL as Settings["logLevel"]) ?? "info",
    serveUi: true,
    ...overrides,
  };
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}