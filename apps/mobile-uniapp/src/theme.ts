import { computed, reactive } from "vue";
import { getThemePref, setThemePref, type ThemePref } from "./lib/settings";

/**
 * 深浅色 token（V7 全集，色值与桌面 styles.css / prototype/redesign.html 逐值一致）。
 * 深色「午夜驾驶舱」：accent #7c8aff（deep #5a67e8）；
 * 浅色「晨间工作室」：accent #4b5bd8（deep #3a48bd）。绿色仅语义 ok 色。
 * 偏好存在 pref.theme：system 跟随系统，light / dark 锁定（机制不动，只换值）。
 */
export interface ThemeTokens {
  /** 页面底（V7 --app） */
  bg: string;
  /** 导航/顶栏/tabbar 面板（V7 --panel） */
  panel: string;
  /** 卡片（V7 --card） */
  card: string;
  /** 输入框底（V7 --input） */
  input: string;
  border: string;
  borderStrong: string;
  text: string;
  /** 次要文字（V7 --muted） */
  textDim: string;
  /** 更弱文字（V7 --dim） */
  textSub: string;
  /** 主色（品牌与前进动作） */
  primary: string;
  primaryDeep: string;
  /** 主色实心按钮上的文字 */
  primaryText: string;
  /** 主色文字（浅色下加深保证可读） */
  accentText: string;
  danger: string;
  dangerSoft: string;
  dangerText: string;
  ok: string;
  okSoft: string;
  okText: string;
  warn: string;
  warnSoft: string;
  warnText: string;
  /** 用户气泡（深色靛蓝深底 / 浅色主色实心） */
  userBubble: string;
  /** 助手气泡（V7 --card 底） */
  botBubble: string;
  /** 助手气泡描边（深色透明 / 浅色实边，V7 --mb-border） */
  mbBorder: string;
  shadow: string;
}

export const lightTheme: ThemeTokens = {
  bg: "#f7f8fb",
  panel: "#ffffff",
  card: "#ffffff",
  input: "#f0f2f8",
  border: "rgba(28, 38, 74, 0.1)",
  borderStrong: "rgba(28, 38, 74, 0.18)",
  text: "#1d2436",
  textDim: "#5b6478",
  textSub: "#6b7688",
  primary: "#4b5bd8",
  primaryDeep: "#3a48bd",
  primaryText: "#ffffff",
  accentText: "#3a48bd",
  danger: "#d94848",
  dangerSoft: "rgba(217, 72, 72, 0.1)",
  dangerText: "#c23b3b",
  ok: "#14a06b",
  okSoft: "rgba(20, 160, 107, 0.1)",
  okText: "#0e8a58",
  warn: "#d98d0d",
  warnSoft: "rgba(217, 141, 13, 0.1)",
  warnText: "#b45309",
  userBubble: "#4b5bd8",
  botBubble: "#ffffff",
  mbBorder: "rgba(28, 38, 74, 0.1)",
  shadow: "0 5px 16px rgba(28, 38, 74, 0.1)",
};

export const darkTheme: ThemeTokens = {
  bg: "#12141c",
  panel: "#181b25",
  card: "#232838",
  input: "#141722",
  border: "rgba(255, 255, 255, 0.08)",
  borderStrong: "rgba(255, 255, 255, 0.16)",
  text: "#eef0f7",
  textDim: "#9aa2b8",
  textSub: "#636b82",
  primary: "#7c8aff",
  primaryDeep: "#5a67e8",
  primaryText: "#ffffff",
  accentText: "#a5b1ff",
  danger: "#f06a6a",
  dangerSoft: "rgba(240, 106, 106, 0.12)",
  dangerText: "#f58c8c",
  ok: "#38b97e",
  okSoft: "rgba(56, 185, 126, 0.13)",
  okText: "#4ed394",
  warn: "#f2b544",
  warnSoft: "rgba(242, 181, 68, 0.12)",
  warnText: "#f2b544",
  userBubble: "#3a44a0",
  botBubble: "#232838",
  mbBorder: "transparent",
  shadow: "0 6px 20px rgba(0, 0, 0, 0.32)",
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
    // 原生 tabbar：V7 色套（选中 = accent-text，底 = panel）
    uni.setTabBarStyle({
      color: dark ? "#636b82" : "#6b7688",
      selectedColor: dark ? "#a5b1ff" : "#3a48bd",
      backgroundColor: tokens.panel,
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

/**
 * 待审批 tab 角标（裁决 3：保留原生 tabbar，用文字角标「!」提示待审批）。
 * 原生 API 不支持 warn 色圆点，按 ARCH §5-5 降级为文字角标。
 */
export function syncApprovalBadge(hasPending: boolean): void {
  try {
    if (hasPending) {
      uni.setTabBarBadge({ index: 0, text: "!" });
    } else {
      uni.removeTabBarBadge({ index: 0 });
    }
  } catch {
    /* 无 tabbar 的页面（H5 直开子页）忽略 */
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

/** 当前生效的深浅 scheme（英雄区等需要按 scheme 换渐变的场景使用）。 */
export function useScheme() {
  return computed<"light" | "dark">(() => themeState.scheme);
}

/** 页面/组件中使用：computed tokens，模板内自动解包。 */
export function useTheme() {
  return computed<ThemeTokens>(() =>
    themeState.scheme === "dark" ? darkTheme : lightTheme,
  );
}
