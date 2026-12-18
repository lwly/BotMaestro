import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { CopilotCliDriver } from "./cli-driver.js";

/** GitHub Copilot CLI Driver；`BOTMAESTRO_COPILOT_BIN` 可覆盖可执行文件路径。 */
export function createCopilotDriver(host?: ProcessHost): EngineDriver {
  return new CopilotCliDriver({}, host);
}
