import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { GeminiCliDriver } from "./cli-driver.js";

/** Gemini CLI Driver；`BOTMAESTRO_GEMINI_BIN` 可覆盖可执行文件路径。 */
export function createGeminiDriver(host?: ProcessHost): EngineDriver {
  return new GeminiCliDriver({}, host);
}
