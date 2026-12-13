import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { DevinCliDriver } from "./cli-driver.js";

/** Devin CLI Driver；`BOTMAESTRO_DEVIN_BIN` 可覆盖可执行文件路径。 */
export function createDevinDriver(host?: ProcessHost): EngineDriver {
  return new DevinCliDriver({}, host);
}
