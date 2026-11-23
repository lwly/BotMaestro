import { spawn, type ChildProcess } from "node:child_process";
import { dirname } from "node:path";

export interface HarnessSpawnOptions {
  nodeBin?: string;
  harnessEntry: string;
  uiDistDir: string;
  host?: string;
  port?: number;
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
  stdio?: "inherit" | "pipe" | "ignore";
}

export interface WaitForHealthOptions {
  url: string;
  timeoutMs?: number;
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Poll `GET /health` until `{ ok: true }` or timeout. */
export async function waitForHealth(
  options: WaitForHealthOptions,
): Promise<void> {
  const {
    url,
    timeoutMs = 30_000,
    intervalMs = 200,
    fetchImpl = fetch,
    sleep = defaultSleep,
  } = options;
  const healthUrl = url.replace(/\/$/, "") + "/health";
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const res = await fetchImpl(healthUrl, {
        signal: AbortSignal.timeout(2_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean };
        if (body.ok === true) return;
      }
      lastError = new Error(`health status ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await sleep(intervalMs);
  }

  const detail =
    lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Harness health check timed out after ${timeoutMs}ms (${detail})`);
}

export function spawnHarness(options: HarnessSpawnOptions): ChildProcess {
  const nodeBin = options.nodeBin ?? process.env.BOTMAESTRO_NODE_BIN ?? "node";
  const host = options.host ?? process.env.BOTMAESTRO_HOST ?? "127.0.0.1";
  const port = String(
    options.port ?? Number(process.env.BOTMAESTRO_PORT ?? "8799"),
  );

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...options.env,
    BOTMAESTRO_HOST: host,
    BOTMAESTRO_PORT: port,
    BOTMAESTRO_UI_DIST: options.uiDistDir,
    BOTMAESTRO_SERVE_UI: "true",
  };
  if (options.dataDir) {
    env.BOTMAESTRO_DATA_DIR = options.dataDir;
  }

  const child = spawn(nodeBin, [options.harnessEntry], {
    env,
    cwd: dirname(options.harnessEntry),
    stdio: options.stdio ?? "inherit",
    windowsHide: true,
  });

  return child;
}

/** SIGTERM then SIGKILL if the child does not exit. */
export async function stopHarness(
  child: ChildProcess | undefined,
  options: { graceMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  if (!child || child.killed || child.exitCode !== null) return;

  const graceMs = options.graceMs ?? 5_000;
  const sleep = options.sleep ?? defaultSleep;

  await new Promise<void>((resolve) => {
    const onExit = (): void => resolve();
    child.once("exit", onExit);
    try {
      child.kill("SIGTERM");
    } catch {
      child.off("exit", onExit);
      resolve();
      return;
    }

    void (async () => {
      await sleep(graceMs);
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      }
      child.off("exit", onExit);
      resolve();
    })();
  });
}
