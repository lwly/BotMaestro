import { computed, reactive } from "vue";

/** 深浅色 token（跟随系统：uni.getSystemInfoSync().theme + uni.onThemeChange）。 */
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

const themeState = reactive<{ scheme: "light" | "dark" }>({ scheme: "dark" });

function syncNativeTheme(scheme: "light" | "dark"): void {
  const dark = scheme === "dark";
  const bg = dark ? darkTheme.bg : lightTheme.bg;
  if (typeof document !== "undefined") {
    document.documentElement.style.setProperty("--bm-bg", bg);
  }
  uni.setTabBarStyle({
    color: dark ? "#9ca3af" : "#6b7280",
    selectedColor: dark ? "#a5b4fc" : "#4f46e5",
    backgroundColor: dark ? "#14161c" : "#ffffff",
    borderStyle: dark ? "black" : "white",
  });
  uni.setNavigationBarColor({
    frontColor: dark ? "#ffffff" : "#000000",
    backgroundColor: dark ? "#0c0d10" : "#f5f6fa",
  });
}

/** App 启动时调用一次：读取系统主题并监听切换。 */
export function initTheme(): void {
  try {
    const info = uni.getSystemInfoSync();
    if (info.theme === "dark" || info.theme === "light") {
      themeState.scheme = info.theme;
    }
  } catch {
    /* 保留默认深色 */
  }
  syncNativeTheme(themeState.scheme);
  try {
    uni.onThemeChange?.((res) => {
      themeState.scheme = res.theme === "dark" ? "dark" : "light";
      syncNativeTheme(themeState.scheme);
    });
  } catch {
    /* H5 无该 API 时忽略 */
  }
}

/** 页面/组件中使用：computed tokens，模板内自动解包。 */
export function useTheme() {
  return computed<ThemeTokens>(() =>
    themeState.scheme === "dark" ? darkTheme : lightTheme,
  );
}
