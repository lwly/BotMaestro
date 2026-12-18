import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { GrokCliDriver } from "./cli-driver.js";

/** Grok CLI Driver；`BOTMAESTRO_GROK_BIN` 可覆盖可执行文件路径。 */
export function createGrokDriver(host?: ProcessHost): EngineDriver {
  return new GrokCliDriver({}, host);
}
