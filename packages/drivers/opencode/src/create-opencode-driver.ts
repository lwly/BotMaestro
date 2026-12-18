import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { OpencodeCliDriver } from "./cli-driver.js";

/** OpenCode CLI Driver；`BOTMAESTRO_OPENCODE_BIN` 可覆盖可执行文件路径。 */
export function createOpencodeDriver(host?: ProcessHost): EngineDriver {
  return new OpencodeCliDriver({}, host);
}
