import { computed, reactive } from "vue";
import { getThemePref, setThemePref, type ThemePref } from "./lib/settings";

/**
 * 深浅色 token。
 * 浅色对齐桌面端 `html[data-theme="light"]`：冷灰底、白卡片、靛蓝强调。
 * 偏好存在 pref.theme：system 跟随系统，light / dark 锁定。
 */
export interface ThemeTokens {
  bg: string;
  card: string;
  border: string;
  text: string;
  textDim: string;
  primary: string;
  primaryText: string;
  danger: string;
  ok: string;
  warn: string;
  userBubble: string;
  botBubble: string;
}

export const lightTheme: ThemeTokens = {
  bg: "#f5f6fa",
  card: "#ffffff",
  border: "rgba(15, 23, 42, 0.1)",
  text: "#1c1e24",
  textDim: "#6b7280",
  primary: "#4f46e5",
  primaryText: "#ffffff",
  danger: "#dc2626",
  ok: "#059669",
  warn: "#b45309",
  userBubble: "#4f46e5",
  botBubble: "#ffffff",
};

export const darkTheme: ThemeTokens = {
  bg: "#0c0d10",
  card: "#191c24",
  border: "rgba(255, 255, 255, 0.08)",
  text: "#f4f4f5",
  textDim: "#9ca3af",
  primary: "#6366f1",
  primaryText: "#ffffff",
  danger: "#f87171",
  ok: "#34d399",
  warn: "#f59e0b",
  userBubble: "#4f46e5",
  botBubble: "#191c24",
};

const themeState = reactive<{ scheme: "light" | "dark"; pref: ThemePref }>({
  scheme: "dark",
  pref: "system",
});

function readSystemScheme(): "light" | "dark" {
  try {
    const info = uni.getSystemInfoSync();
    if (info.theme === "light" || info.theme === "dark") return info.theme;
  } catch {
    /* 读不到系统主题时用深色 */
  }
  return "dark";
}

function resolveScheme(pref: ThemePref): "light" | "dark" {
  return pref === "system" ? readSystemScheme() : pref;
}

function syncNativeTheme(scheme: "light" | "dark"): void {
  const dark = scheme === "dark";
  const tokens = dark ? darkTheme : lightTheme;
  if (typeof document !== "undefined") {
    document.documentElement.style.setProperty("--bm-bg", tokens.bg);
    document.documentElement.style.colorScheme = scheme;
  }
  try {
    uni.setTabBarStyle({
      color: dark ? "#9ca3af" : "#6b7280",
      selectedColor: dark ? "#a5b4fc" : "#4f46e5",
      backgroundColor: dark ? "#14161c" : "#ffffff",
      borderStyle: dark ? "black" : "white",
    });
  } catch {
    /* 非 tab 页调用时忽略 */
  }
  try {
    uni.setNavigationBarColor({
      frontColor: dark ? "#ffffff" : "#000000",
      backgroundColor: tokens.bg,
    });
  } catch {
    /* 自定义导航页忽略 */
  }
  try {
    uni.setBackgroundColor({
      backgroundColor: tokens.bg,
      backgroundColorTop: tokens.bg,
      backgroundColorBottom: tokens.bg,
    });
  } catch {
    /* H5 无该 API 时忽略 */
  }
}

function applyPref(pref: ThemePref): void {
  themeState.pref = pref;
  themeState.scheme = resolveScheme(pref);
  syncNativeTheme(themeState.scheme);
}

/** 设置页切换外观：写入本地偏好并立即换肤。 */
export function setAppTheme(pref: ThemePref): void {
  setThemePref(pref);
  applyPref(pref);
}

/** App 启动时调用一次：读偏好；选「系统」时再监听系统切换。 */
export function initTheme(): void {
  applyPref(getThemePref());
  try {
    uni.onThemeChange?.((res) => {
      if (themeState.pref !== "system") return;
      themeState.scheme = res.theme === "light" ? "light" : "dark";
      syncNativeTheme(themeState.scheme);
    });
  } catch {
    /* H5 无该 API 时忽略 */
  }
}

export function useThemePref() {
  return computed(() => themeState.pref);
}

/** 页面/组件中使用：computed tokens，模板内自动解包。 */
export function useTheme() {
  return computed<ThemeTokens>(() =>
    themeState.scheme === "dark" ? darkTheme : lightTheme,
  );
}
