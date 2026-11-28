import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

/**
 * 手机端本地存储：
 * - mobileToken 等敏感凭据 → SecureStore（不明文 AsyncStorage）；
 * - 主题/通知偏好 → AsyncStorage。
 */

const K_TOKEN = "relay.mobileToken";
const K_RELAY_URL = "relay.relayUrl";
const K_DEVICE_ID = "relay.deviceId";
const K_DEVICE_NAME = "relay.deviceName";

const K_PREF_NOTIFICATIONS = "pref.notifications";
const K_PREF_THEME = "pref.theme"; // "system" | "light" | "dark"
const K_RELAY_OVERRIDE = "pref.relayUrl"; // 云端地址覆盖（远程部署用）

export interface BindingInfo {
  mobileToken: string;
  relayUrl: string;
  deviceId: string;
  deviceName: string;
}

export async function loadBinding(): Promise<BindingInfo | null> {
  try {
    const [mobileToken, relayUrl, deviceId, deviceName] = await Promise.all([
      SecureStore.getItemAsync(K_TOKEN),
      SecureStore.getItemAsync(K_RELAY_URL),
      SecureStore.getItemAsync(K_DEVICE_ID),
      SecureStore.getItemAsync(K_DEVICE_NAME),
    ]);
    if (mobileToken && relayUrl && deviceId && deviceName) {
      return { mobileToken, relayUrl, deviceId, deviceName };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveBinding(info: BindingInfo): Promise<void> {
  await SecureStore.setItemAsync(K_TOKEN, info.mobileToken);
  await SecureStore.setItemAsync(K_RELAY_URL, info.relayUrl);
  await SecureStore.setItemAsync(K_DEVICE_ID, info.deviceId);
  await SecureStore.setItemAsync(K_DEVICE_NAME, info.deviceName);
}

/** 退出登录：清除本地令牌（解绑仍需云端 /binding/unbind）。 */
export async function clearBinding(): Promise<void> {
  await SecureStore.deleteItemAsync(K_TOKEN);
  await SecureStore.deleteItemAsync(K_RELAY_URL);
  await SecureStore.deleteItemAsync(K_DEVICE_ID);
  await SecureStore.deleteItemAsync(K_DEVICE_NAME);
}

export async function getNotificationPref(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(K_PREF_NOTIFICATIONS);
  return raw !== "off";
}

export async function setNotificationPref(on: boolean): Promise<void> {
  await AsyncStorage.setItem(K_PREF_NOTIFICATIONS, on ? "on" : "off");
}

export type ThemePref = "system" | "light" | "dark";

export async function getThemePref(): Promise<ThemePref> {
  const raw = await AsyncStorage.getItem(K_PREF_THEME);
  return raw === "light" || raw === "dark" ? raw : "system";
}

export async function setThemePref(pref: ThemePref): Promise<void> {
  await AsyncStorage.setItem(K_PREF_THEME, pref);
}

/** 云端地址覆盖（如 ws://relay.example.com/ws）；未设置返回 null（用默认本机地址）。 */
export async function getRelayOverride(): Promise<string | null> {
  return AsyncStorage.getItem(K_RELAY_OVERRIDE);
}

export async function setRelayOverride(url: string): Promise<void> {
  await AsyncStorage.setItem(K_RELAY_OVERRIDE, url);
}
