/** 深浅色 token（跟随系统：使用 useColorScheme 切换）。 */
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

export function themeFor(
  colorScheme: "light" | "dark" | null | undefined,
): ThemeTokens {
  return colorScheme === "dark" ? darkTheme : lightTheme;
}
