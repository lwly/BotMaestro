import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * 手机端本地存储：
 * - mobileToken 等敏感凭据 → 原生端 SecureStore（不明文 AsyncStorage）；
 *   Web 端 expo-secure-store 是空实现（会抛错），降级 AsyncStorage（localStorage）；
 * - 主题/通知偏好 → AsyncStorage。
 */

/** Web 端凭据降级通道：AsyncStorage（localStorage）。 */
const secure =
  Platform.OS === "web"
    ? {
        setItemAsync: (k: string, v: string): Promise<void> => AsyncStorage.setItem(k, v),
        getItemAsync: (k: string): Promise<string | null> => AsyncStorage.getItem(k),
        deleteItemAsync: (k: string): Promise<void> => AsyncStorage.removeItem(k),
      }
    : SecureStore;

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
      secure.getItemAsync(K_TOKEN),
      secure.getItemAsync(K_RELAY_URL),
      secure.getItemAsync(K_DEVICE_ID),
      secure.getItemAsync(K_DEVICE_NAME),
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
  await secure.setItemAsync(K_TOKEN, info.mobileToken);
  await secure.setItemAsync(K_RELAY_URL, info.relayUrl);
  await secure.setItemAsync(K_DEVICE_ID, info.deviceId);
  await secure.setItemAsync(K_DEVICE_NAME, info.deviceName);
}

/** 退出登录：清除本地令牌（解绑仍需云端 /binding/unbind）。 */
export async function clearBinding(): Promise<void> {
  await secure.deleteItemAsync(K_TOKEN);
  await secure.deleteItemAsync(K_RELAY_URL);
  await secure.deleteItemAsync(K_DEVICE_ID);
  await secure.deleteItemAsync(K_DEVICE_NAME);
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
  const raw = await AsyncStorage.getItem(K_RELAY_OVERRIDE);
  return raw && raw.trim() !== "" ? raw.trim() : null;
}

export async function setRelayOverride(url: string): Promise<void> {
  const trimmed = url.trim();
  if (trimmed === "") {
    await clearRelayOverride();
    return;
  }
  await AsyncStorage.setItem(K_RELAY_OVERRIDE, trimmed);
}

/** 清除云端地址覆盖（恢复默认本机地址）。 */
export async function clearRelayOverride(): Promise<void> {
  await AsyncStorage.removeItem(K_RELAY_OVERRIDE);
}
