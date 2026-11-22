import type { EngineDriver } from "@botmaestro/driver-core";
import { CodexCliDriver } from "./cli-driver.js";
import { CodexMockDriver } from "./mock-driver.js";

/** 测试与默认本地开发用 mock；`BOTMAESTRO_CODEX_DRIVER=cli` 启用真 CLI。 */
export function createCodexDriver(): EngineDriver {
  const mode = process.env.BOTMAESTRO_CODEX_DRIVER ?? "mock";
  if (mode === "cli") {
    return new CodexCliDriver();
  }
  return new CodexMockDriver();
}