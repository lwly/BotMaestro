/**
 * 手机端本地存储（uni storage）：
 * - 绑定凭据（mobileToken 等）→ uni storage（App 端为原生存储；如需硬件级加密，
 *   后续可在 App 端换 plus.storage 加密方案）；
 * - 主题/通知偏好/云端地址覆盖 → 同一存储不同 key。
 */

const K_TOKEN = "relay.mobileToken";
const K_RELAY_URL = "relay.relayUrl";
const K_DEVICE_ID = "relay.deviceId";
const K_DEVICE_NAME = "relay.deviceName";
const K_CONTENT_KEY = "relay.contentKey";

const K_PREF_NOTIFICATIONS = "pref.notifications";
const K_PREF_THEME = "pref.theme"; // "system" | "light" | "dark"
const K_RELAY_OVERRIDE = "pref.relayUrl"; // 云端地址覆盖（远程部署用）

export interface BindingInfo {
  mobileToken: string;
  relayUrl: string;
  deviceId: string;
  deviceName: string;
  /** 扫码得到的对话密钥。只输 6 位码时没有，密封帧无法解开。 */
  contentKey?: string;
}

function getString(key: string): string | null {
  try {
    const raw = uni.getStorageSync(key);
    return typeof raw === "string" && raw !== "" ? raw : null;
  } catch {
    return null;
  }
}

function setString(key: string, value: string): void {
  try {
    uni.setStorageSync(key, value);
  } catch {
    /* ignore */
  }
}

function removeKey(key: string): void {
  try {
    uni.removeStorageSync(key);
  } catch {
    /* ignore */
  }
}

export function loadBinding(): BindingInfo | null {
  const mobileToken = getString(K_TOKEN);
  const relayUrl = getString(K_RELAY_URL);
  const deviceId = getString(K_DEVICE_ID);
  const deviceName = getString(K_DEVICE_NAME);
  if (mobileToken && relayUrl && deviceId && deviceName) {
    const contentKey = getString(K_CONTENT_KEY) ?? undefined;
    return { mobileToken, relayUrl, deviceId, deviceName, ...(contentKey ? { contentKey } : {}) };
  }
  return null;
}

export function saveBinding(info: BindingInfo): void {
  setString(K_TOKEN, info.mobileToken);
  setString(K_RELAY_URL, info.relayUrl);
  setString(K_DEVICE_ID, info.deviceId);
  setString(K_DEVICE_NAME, info.deviceName);
  if (info.contentKey) setString(K_CONTENT_KEY, info.contentKey);
  else removeKey(K_CONTENT_KEY);
}

/** 退出登录：清除本地令牌（解绑仍需云端 /binding/unbind）。 */
export function clearBinding(): void {
  removeKey(K_TOKEN);
  removeKey(K_RELAY_URL);
  removeKey(K_DEVICE_ID);
  removeKey(K_DEVICE_NAME);
  removeKey(K_CONTENT_KEY);
}

export function getNotificationPref(): boolean {
  return getString(K_PREF_NOTIFICATIONS) !== "off";
}

export function setNotificationPref(on: boolean): void {
  setString(K_PREF_NOTIFICATIONS, on ? "on" : "off");
}

export type ThemePref = "system" | "light" | "dark";

export function getThemePref(): ThemePref {
  const raw = getString(K_PREF_THEME);
  return raw === "light" || raw === "dark" ? raw : "system";
}

export function setThemePref(pref: ThemePref): void {
  setString(K_PREF_THEME, pref);
}

/** 云端地址覆盖（如 ws://relay.example.com/ws）；未设置返回 null（用默认本机地址）。 */
export function getRelayOverride(): string | null {
  const raw = getString(K_RELAY_OVERRIDE);
  return raw && raw.trim() !== "" ? raw.trim() : null;
}

export function setRelayOverride(url: string): void {
  const trimmed = url.trim();
  if (trimmed === "") {
    clearRelayOverride();
    return;
  }
  setString(K_RELAY_OVERRIDE, trimmed);
}

/** 清除云端地址覆盖（恢复默认本机地址）。 */
export function clearRelayOverride(): void {
  removeKey(K_RELAY_OVERRIDE);
}

const DEFAULT_RELAY_HTTP = "http://127.0.0.1:8790";

/**
 * 拆出覆盖地址里的查询串（如 ?sharecode=xxx，反代门禁参数）。
 * 返回的 query 原样（含 ?），无查询串时为 ""。
 */
function splitRelayOverride(): { url: string; query: string } | null {
  const override = getRelayOverride();
  if (!override) return null;
  const qi = override.indexOf("?");
  return {
    url: qi >= 0 ? override.slice(0, qi) : override,
    query: qi >= 0 ? override.slice(qi) : "",
  };
}

/**
 * 归一化为 REST 基址（http(s)://host[:port]，去掉 /ws 结尾与查询串）。
 * 覆盖值允许 ws://、wss://、http://、https:// 任一写法。
 * 注意：REST 调用时需在路径后拼上 resolveRelayHttpQuery()。
 */
export function resolveRelayHttpBase(): string {
  const parts = splitRelayOverride();
  if (!parts) return DEFAULT_RELAY_HTTP;
  const url = parts.url.replace(/^ws(s?):/, "http$1:").replace(/\/ws\/?$/, "");
  return url.replace(/\/$/, "");
}

/** REST 请求需携带的查询串（反代门禁参数，如 ?sharecode=xxx；默认 ""）。 */
export function resolveRelayHttpQuery(): string {
  return splitRelayOverride()?.query ?? "";
}

/** 归一化为 WSS 基址（ws(s)://host[:port]/ws[?query]），查询串原样保留。 */
export function resolveRelayWsUrl(): string {
  const parts = splitRelayOverride();
  if (!parts) return DEFAULT_RELAY_HTTP.replace(/^http/, "ws") + "/ws";
  const url = parts.url.replace(/^http(s?):/, "ws$1:");
  const wsPath = /\/ws\/?$/.test(url) ? url : url.replace(/\/$/, "") + "/ws";
  return wsPath + parts.query;
}
