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
  bg: "#f5f6f8",
  card: "#ffffff",
  border: "#e2e5ea",
  text: "#1c1e21",
  textDim: "#65676b",
  primary: "#2563eb",
  primaryText: "#ffffff",
  danger: "#dc2626",
  ok: "#16a34a",
  warn: "#d97706",
  userBubble: "#2563eb",
  botBubble: "#ffffff",
};

export const darkTheme: ThemeTokens = {
  bg: "#101214",
  card: "#1c1f24",
  border: "#2d3239",
  text: "#e6e8eb",
  textDim: "#9aa0a6",
  primary: "#3b82f6",
  primaryText: "#ffffff",
  danger: "#ef4444",
  ok: "#22c55e",
  warn: "#f59e0b",
  userBubble: "#1d4ed8",
  botBubble: "#1c1f24",
};

const themeState = reactive<{ scheme: "light" | "dark" }>({ scheme: "light" });

/** App 启动时调用一次：读取系统主题并监听切换。 */
export function initTheme(): void {
  try {
    const info = uni.getSystemInfoSync();
    if (info.theme === "dark" || info.theme === "light") {
      themeState.scheme = info.theme;
    }
  } catch {
    /* 默认浅色 */
  }
  try {
    uni.onThemeChange?.((res) => {
      themeState.scheme = res.theme === "dark" ? "dark" : "light";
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
