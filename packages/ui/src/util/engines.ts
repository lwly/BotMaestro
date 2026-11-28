import type { EngineId, ProbeResult } from "@botmaestro/protocol";
import { engineLabel } from "../api.js";

export function findEngineProbe(
  engines: ProbeResult[],
  engine: EngineId | string | undefined,
): ProbeResult | undefined {
  if (!engine) return undefined;
  return engines.find((e) => e.engine === engine);
}

export function engineStatusLabel(probe: ProbeResult | undefined): string {
  if (!probe) return "未知";
  if (!probe.installed) {
    // API 型引擎（如 DeepSeek）没有 CLI，「未安装」实际是未配置密钥，给用户可执行的提示
    if (probe.detail?.includes("API Key")) return "未配置密钥";
    return "不可用";
  }
  if (probe.loggedIn === false) return "未登录";
  if (probe.loggedIn === true) return "已登录";
  return probe.version ? `已安装 · ${probe.version}` : "已安装";
}

export function engineUnavailableHint(
  probe: ProbeResult | undefined,
  engine: EngineId | string,
): string | null {
  if (!probe || probe.installed) return null;
  return (
    probe.detail ??
    `${engineLabel(engine)} CLI 未安装或不在 PATH，发送消息将收到不可用提示。`
  );
}
