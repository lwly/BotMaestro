import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Settings } from "@botmaestro/protocol";

const harnessPkgRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");

export const HARNESS_VERSION = "0.0.1";

export interface HarnessConfig extends Settings {
  dataDir: string;
  uiDistDir: string;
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

  return {
    host,
    port,
    dataDir,
    uiDistDir,
    maxGlobalActiveTurns: 8,
    approvalTimeoutMs: 300_000,
    logLevel: (process.env.BOTMAESTRO_LOG_LEVEL as Settings["logLevel"]) ?? "info",
    serveUi: process.env.BOTMAESTRO_SERVE_UI !== "false",
    ...overrides,
  };
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}