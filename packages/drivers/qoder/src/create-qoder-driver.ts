import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { QoderCliDriver } from "./cli-driver.js";

/** Qoder CLI Driver；`BOTMAESTRO_QODER_BIN` 可覆盖可执行文件路径。 */
export function createQoderDriver(host?: ProcessHost): EngineDriver {
  return new QoderCliDriver({}, host);
}
