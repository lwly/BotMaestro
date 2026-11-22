import type { EngineDriver } from "@botmaestro/driver-core";
import { CodeBuddyCliDriver } from "./cli-driver.js";

/** CodeBuddy CLI Driver；`BOTMAESTRO_CODEBUDDY_BIN` 可覆盖可执行文件路径。 */
export function createCodeBuddyDriver(): EngineDriver {
  return new CodeBuddyCliDriver();
}
