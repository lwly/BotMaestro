/**
 * Local mock Sync backend (OQ-12): shared directory keyed by userId so two
 * Harness dataDirs can push/pull the same cloud workspace.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CloudWorkspace, SyncEntity } from "./types.js";

export class MockSyncBackend {
  constructor(private readonly mockDir: string) {}

  async pull(userId: string): Promise<CloudWorkspace | null> {
    try {
      const raw = await readFile(this.workspacePath(userId), "utf8");
      const parsed = JSON.parse(raw) as CloudWorkspace;
      if (parsed?.version !== 1 || !Array.isArray(parsed.entities)) return null;
      return parsed;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return null;
      throw err;
    }
  }

  async push(userId: string, entities: SyncEntity[]): Promise<CloudWorkspace> {
    await mkdir(this.userDir(userId), { recursive: true });
    const workspace: CloudWorkspace = {
      version: 1,
      userId,
      entities,
      updatedAt: new Date().toISOString(),
    };
    await writeFile(
      this.workspacePath(userId),
      `${JSON.stringify(workspace, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    return workspace;
  }

  async delete(userId: string): Promise<void> {
    try {
      await rm(this.userDir(userId), { recursive: true, force: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
    }
  }

  private userDir(userId: string): string {
    const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    return join(this.mockDir, safe);
  }

  private workspacePath(userId: string): string {
    return join(this.userDir(userId), "workspace.json");
  }
}
