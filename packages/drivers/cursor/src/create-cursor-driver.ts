import type { EngineDriver } from "@botmaestro/driver-core";
import { CursorCliDriver } from "./cli-driver.js";

/** Cursor Agent CLI Driver；`BOTMAESTRO_CURSOR_BIN` 可覆盖可执行文件路径。 */
export function createCursorDriver(): EngineDriver {
  return new CursorCliDriver();
}
