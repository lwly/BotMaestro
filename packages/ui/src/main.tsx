import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles.css";

/**
 * 渲染前先落主题，避免浅色用户刷新时闪现深色。
 * 三态迁移（V7 P0-2）：localStorage `botmaestro.theme` ∈ auto/light/dark；
 * 旧版本只写过 "light" → 原样保留为 light，其余（缺省/未知值）视为 auto，
 * auto 跟随 prefers-color-scheme 初值（App.tsx 内持续监听系统切换）。
 */
const themePref = window.localStorage.getItem("botmaestro.theme");
const systemPrefersLight = window.matchMedia(
  "(prefers-color-scheme: light)",
).matches;
const initialTheme =
  themePref === "light"
    ? "light"
    : themePref === "dark"
      ? "dark"
      : systemPrefersLight
        ? "light"
        : "dark";
document.documentElement.dataset.theme = initialTheme;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
