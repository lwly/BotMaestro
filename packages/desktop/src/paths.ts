import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileDefaults, resolveProfile } from "@botmaestro/protocol";

const require = createRequire(import.meta.url);
const desktopSrcDir = dirname(fileURLToPath(import.meta.url));

/** Directory containing this package's compiled `dist/` (or `src/` under tsx). */
export function desktopPackageRoot(): string {
  // dist/paths.js → package root; src/paths.ts under tests also → package root
  return join(desktopSrcDir, "..");
}

/**
 * Resolve Harness entry (`main.js`) and UI static dir.
 * Order: env override → Electron resources (packaged) → monorepo packages/.
 */
export function resolveRuntimePaths(options: {
  resourcesPath?: string;
  env?: NodeJS.ProcessEnv;
}): { harnessEntry: string; uiDistDir: string } {
  const env = options.env ?? process.env;

  const harnessFromEnv = env.BOTMAESTRO_HARNESS_ENTRY?.trim();
  const uiFromEnv = env.BOTMAESTRO_UI_DIST?.trim();

  const packagedHarness = options.resourcesPath
    ? join(options.resourcesPath, "harness", "main.js")
    : undefined;
  const packagedUi = options.resourcesPath
    ? join(options.resourcesPath, "ui")
    : undefined;

  const monorepoHarness = join(
    desktopPackageRoot(),
    "..",
    "harness",
    "dist",
    "main.js",
  );
  const monorepoUi = join(desktopPackageRoot(), "..", "ui", "dist");

  let harnessEntry =
    harnessFromEnv ||
    (packagedHarness && existsSync(packagedHarness) ? packagedHarness : "") ||
    monorepoHarness;

  // Prefer workspace harness when packaged copy lacks node_modules (dev pack).
  if (
    !harnessFromEnv &&
    packagedHarness &&
    existsSync(packagedHarness) &&
    existsSync(monorepoHarness)
  ) {
    try {
      require.resolve("@botmaestro/protocol", {
        paths: [dirname(monorepoHarness)],
      });
      harnessEntry = monorepoHarness;
    } catch {
      harnessEntry = packagedHarness;
    }
  }

  const uiDistDir =
    uiFromEnv ||
    (packagedUi && existsSync(join(packagedUi, "index.html"))
      ? packagedUi
      : "") ||
    monorepoUi;

  return { harnessEntry, uiDistDir };
}

export function defaultHarnessUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const host = env.BOTMAESTRO_HOST ?? "127.0.0.1";
  // 无显式端口时按 profile 分流默认值（packaged→8799 / dev→8800）
  const port =
    env.BOTMAESTRO_PORT ?? String(profileDefaults(resolveProfile(env)).port);
  return `http://${host}:${port}`;
}
