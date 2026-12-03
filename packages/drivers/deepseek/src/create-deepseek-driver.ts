import type { EngineDriver, ProcessHost } from "@botmaestro/driver-core";
import { DeepSeekCliDriver } from "./cli-driver.js";

/** 只接 dsh。登录和模型由 CLI 自己管。 */
export function createDeepSeekDriver(host?: ProcessHost): EngineDriver {
  return new DeepSeekCliDriver({}, host);
}
