import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureDataLayout } from "../src/persistence/data-dir.js";

describe("ensureDataLayout", () => {
  it("数据目录仅当前用户可访问", async () => {
    const root = await mkdtemp(join(tmpdir(), "bm-data-parent-"));
    const dataDir = join(root, "data");
    await ensureDataLayout(dataDir);
    if (process.platform !== "win32") {
      expect((await stat(dataDir)).mode & 0o777).toBe(0o700);
    }
  });
});
