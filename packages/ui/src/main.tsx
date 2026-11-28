import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles.css";

// 渲染前先落主题，避免浅色用户刷新时闪现深色
if (window.localStorage.getItem("botmaestro.theme") === "light") {
  document.documentElement.dataset.theme = "light";
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);