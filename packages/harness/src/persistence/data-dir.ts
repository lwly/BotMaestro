import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";

export async function ensureDataLayout(dataDir: string): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  if (process.platform !== "win32") {
    await chmod(dataDir, 0o700);
  }
  await mkdir(join(dataDir, "bots"), { recursive: true });
  await mkdir(join(dataDir, "teams"), { recursive: true });
  await mkdir(join(dataDir, "threads"), { recursive: true });
  await mkdir(join(dataDir, "logs"), { recursive: true });
  await mkdir(join(dataDir, "approvals"), { recursive: true });
  await mkdir(join(dataDir, "account"), { recursive: true });
  await mkdir(join(dataDir, "sync"), { recursive: true });
}