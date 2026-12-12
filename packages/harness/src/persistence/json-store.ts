import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

export async function readJsonFile<T>(
  path: string,
  fallback: T,
): Promise<T> {
  try {
    const raw = await readFile(path, "utf8");
    return JSON.parse(raw) as T;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return fallback;
    throw err;
  }
}

const writeQueues = new Map<string, Promise<void>>();

async function writeJsonAtomicInner(path: string, serialized: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(tmp, "w");
    await file.writeFile(serialized, "utf8");
    await file.sync();
    await file.close();
    file = undefined;
    await rename(tmp, path);
  } catch (err) {
    if (file) await file.close().catch(() => {});
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

/** 同一路径串行化原子写；随机 tmp 名避免多进程/并发写互相覆盖。 */
export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  const prev = writeQueues.get(path) ?? Promise.resolve();
  const next = prev.then(
    () => writeJsonAtomicInner(path, serialized),
    () => writeJsonAtomicInner(path, serialized),
  );
  const stored = next.catch(() => {});
  writeQueues.set(path, stored);
  try {
    await next;
  } finally {
    if (writeQueues.get(path) === stored) writeQueues.delete(path);
  }
}

export function dataPath(dataDir: string, ...parts: string[]): string {
  return join(dataDir, ...parts);
}