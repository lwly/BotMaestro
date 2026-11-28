import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveDeepSeekMode, resolveDshBin } from "../src/cli-driver.js";

describe("resolveDshBin", () => {
  it("显式指定 BOTMAESTRO_DEEPSEEK_DSH_BIN 且可执行时命中", () => {
    const dir = mkdtempSync(join(tmpdir(), "dsh-bin-"));
    const bin = join(dir, "dsh");
    writeFileSync(bin, "#!/bin/sh\n");
    chmodSync(bin, 0o755);
    expect(resolveDshBin({ BOTMAESTRO_DEEPSEEK_DSH_BIN: bin } as NodeJS.ProcessEnv)).toBe(bin);
  });

  it("显式指定但不存在/不可执行时返回 null", () => {
    expect(
      resolveDshBin({
        BOTMAESTRO_DEEPSEEK_DSH_BIN: "/nonexistent/dsh-path",
      } as NodeJS.ProcessEnv),
    ).toBeNull();
  });

  it("PATH 里找不到时返回 null", () => {
    expect(resolveDshBin({ PATH: "/nonexistent-dir" } as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe("resolveDeepSeekMode", () => {
  it("显式 BOTMAESTRO_DEEPSEEK_DRIVER 优先（大小写不敏感）", () => {
    expect(
      resolveDeepSeekMode({ BOTMAESTRO_DEEPSEEK_DRIVER: "CLI" } as NodeJS.ProcessEnv),
    ).toBe("cli");
    expect(
      resolveDeepSeekMode({
        BOTMAESTRO_DEEPSEEK_DRIVER: "api",
        BOTMAESTRO_DEEPSEEK_DSH_BIN: "/nonexistent/dsh",
      } as NodeJS.ProcessEnv),
    ).toBe("api");
  });

  it("未指定时：装有 dsh → cli，未装 → api", () => {
    const dir = mkdtempSync(join(tmpdir(), "dsh-bin-"));
    const bin = join(dir, "dsh");
    writeFileSync(bin, "#!/bin/sh\n");
    chmodSync(bin, 0o755);
    expect(
      resolveDeepSeekMode({ PATH: dir } as NodeJS.ProcessEnv),
    ).toBe("cli");
    expect(
      resolveDeepSeekMode({ PATH: "/nonexistent-dir" } as NodeJS.ProcessEnv),
    ).toBe("api");
  });
});
