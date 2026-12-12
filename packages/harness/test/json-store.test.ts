import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readJsonFile, writeJsonAtomic } from "../src/persistence/json-store.js";

describe("writeJsonAtomic", () => {
  it("并发写同一路径串行化，最终落盘最后一次写入", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-json-store-"));
    const path = join(dir, "state.json");

    await Promise.all(
      Array.from({ length: 40 }, (_, i) => writeJsonAtomic(path, { i })),
    );

    await expect(readJsonFile(path, null)).resolves.toEqual({ i: 39 });
    expect((await readdir(dir)).filter((f) => f.includes(".tmp"))).toEqual([]);
  });
});
