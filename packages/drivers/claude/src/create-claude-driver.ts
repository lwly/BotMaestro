import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { ClaudeCliDriver } from "./cli-driver.js";

/** Claude Code CLI Driver；`BOTMAESTRO_CLAUDE_BIN` 可覆盖可执行文件路径。 */
export function createClaudeDriver(host?: ProcessHost): EngineDriver {
  return new ClaudeCliDriver({}, host);
}
