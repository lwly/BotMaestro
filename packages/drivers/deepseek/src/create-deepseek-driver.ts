import type { EngineDriver } from "@botmaestro/driver-core";
import { DeepSeekApiDriver } from "./api-driver.js";
import { resolveDeepSeekMode, DeepSeekCliDriver } from "./cli-driver.js";

/**
 * DeepSeek Driver 工厂：优先 CLI（DeepSeek Harness dsh）。
 * - BOTMAESTRO_DEEPSEEK_DRIVER=cli|api 显式指定；
 * - 未指定时自动探测：本机装有 dsh → CLI 模式（完整 agent 能力），
 *   未装 dsh → 回退 API 直连模式（DeepSeekApiDriver，无工具能力）。
 */
export function createDeepSeekDriver(): EngineDriver {
  if (resolveDeepSeekMode() === "cli") {
    return new DeepSeekCliDriver();
  }
  return new DeepSeekApiDriver();
}
