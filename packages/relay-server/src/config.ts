/**
 * relay-server 运行配置：端口与绑定地址。
 * 原型期本地跑，正式期仅改 env 部署公网 WSS（TECH U1）。
 * 默认端口按运行身份（profile）分流：production 8790、dev 8791；
 * env RELAY_PORT 显式指定时优先（部署脚本固定 8790，不受 profile 影响）。
 */
import { profileDefaults, resolveProfile } from "@botmaestro/protocol";

export interface RelayConfig {
  host: string;
  port: number;
}

export function loadRelayConfig(): RelayConfig {
  const defaults = profileDefaults(resolveProfile());
  const port = envInt("RELAY_PORT", defaults.relayPort);
  const host = process.env.RELAY_HOST ?? "0.0.0.0";
  return { host, port };
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}
