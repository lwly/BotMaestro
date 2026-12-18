import { access, constants } from "node:fs/promises";
import { resolveDataDir } from "@botmaestro/protocol";
import { createCodeBuddyDriver } from "@botmaestro/driver-codebuddy";
import { createCodexDriver } from "@botmaestro/driver-codex";
import { createCursorDriver } from "@botmaestro/driver-cursor";
import { createDeepSeekDriver } from "@botmaestro/driver-deepseek";
import { createDevinDriver } from "@botmaestro/driver-devin";
import { createClaudeDriver } from "@botmaestro/driver-claude";
import { createOpencodeDriver } from "@botmaestro/driver-opencode";
import { createKiroDriver } from "@botmaestro/driver-kiro";
import { createCopilotDriver } from "@botmaestro/driver-copilot";
import { createQoderDriver } from "@botmaestro/driver-qoder";
import { createQoderCnDriver } from "@botmaestro/driver-qodercn";
import { createGrokDriver } from "@botmaestro/driver-grok";
import { createGeminiDriver } from "@botmaestro/driver-gemini";
import type { ProbeResult } from "@botmaestro/protocol";

export interface DoctorReport {
  harness: { reachable: boolean; health?: unknown };
  dataDir: string;
  dataDirWritable: boolean;
  localEngines: ProbeResult[];
}

export async function runLocalDoctor(): Promise<DoctorReport> {
  const dataDir = resolveDataDir();
  let dataDirWritable: boolean;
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
    createDevinDriver().probe(),
    createClaudeDriver().probe(),
    createOpencodeDriver().probe(),
    createKiroDriver().probe(),
    createCopilotDriver().probe(),
    createQoderDriver().probe(),
    createQoderCnDriver().probe(),
    createGrokDriver().probe(),
    createGeminiDriver().probe(),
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
