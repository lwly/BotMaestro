import { access, constants } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCodeBuddyDriver } from "@botmaestro/driver-codebuddy";
import { createCodexDriver } from "@botmaestro/driver-codex";
import { createCursorDriver } from "@botmaestro/driver-cursor";
import { createDeepSeekDriver } from "@botmaestro/driver-deepseek";
import type { ProbeResult } from "@botmaestro/protocol";

export interface DoctorReport {
  harness: { reachable: boolean; health?: unknown };
  dataDir: string;
  dataDirWritable: boolean;
  localEngines: ProbeResult[];
}

export async function runLocalDoctor(): Promise<DoctorReport> {
  const dataDir = process.env.BOTMAESTRO_DATA_DIR ?? join(homedir(), ".botmaestro");
  let dataDirWritable = false;
  try {
    await access(dataDir, constants.W_OK);
    dataDirWritable = true;
  } catch {
    dataDirWritable = false;
  }

  const localEngines: ProbeResult[] = await Promise.all([
    createCursorDriver().probe(),
    createCodexDriver().probe(),
    createCodeBuddyDriver().probe(),
    createDeepSeekDriver().probe(),
  ]);

  return {
    harness: { reachable: false },
    dataDir,
    dataDirWritable,
    localEngines,
  };
}

export async function fetchHarnessHealth(
  host: string,
  port: string,
): Promise<{ reachable: boolean; health?: unknown }> {
  try {
    const res = await fetch(`http://${host}:${port}/health`);
    const health = (await res.json()) as unknown;
    return { reachable: res.ok, health };
  } catch {
    return { reachable: false };
  }
}
