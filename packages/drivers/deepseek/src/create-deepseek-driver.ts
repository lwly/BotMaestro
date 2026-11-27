import type { EngineDriver } from "@botmaestro/driver-core";
import { DeepSeekApiDriver } from "./api-driver.js";

/**
 * DeepSeek API Driver。
 * - Key：`DEEPSEEK_API_KEY`（设置页会话注入 / 桌面钥匙串）。
 * - 端点：`BOTMAESTRO_DEEPSEEK_BASE_URL` 可覆盖（默认 https://api.deepseek.com）。
 */
export function createDeepSeekDriver(): EngineDriver {
  return new DeepSeekApiDriver();
}
