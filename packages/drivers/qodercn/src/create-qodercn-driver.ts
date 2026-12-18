import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { QoderCnCliDriver } from "./cli-driver.js";

/** Qoder CN CLI Driver；`BOTMAESTRO_QODER_BIN` 可覆盖可执行文件路径。 */
export function createQoderCnDriver(host?: ProcessHost): EngineDriver {
  return new QoderCnCliDriver({}, host);
}
