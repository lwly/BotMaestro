/**
 * relay-server 运行配置：端口与绑定地址。
 * 原型期本地跑（默认 8790），正式期仅改 env 部署公网 WSS（TECH U1）。
 */

export interface RelayConfig {
  host: string;
  port: number;
}

export function loadRelayConfig(): RelayConfig {
  const port = envInt("RELAY_PORT", 8790);
  const host = process.env.RELAY_HOST ?? "0.0.0.0";
  return { host, port };
}

function envInt(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}
