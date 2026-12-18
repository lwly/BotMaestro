import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { KiroCliDriver } from "./cli-driver.js";

/** Kiro CLI Driver；`BOTMAESTRO_KIRO_BIN` 可覆盖可执行文件路径。 */
export function createKiroDriver(host?: ProcessHost): EngineDriver {
  return new KiroCliDriver({}, host);
}
