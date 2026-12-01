<script setup lang="ts">
import { onLaunch, onShow } from "@dcloudio/uni-app";
import { watch } from "vue";
import { initTheme, useTheme } from "./theme";
import { ensureConnected } from "./lib/connection";
import { useMobileStore } from "./lib/store";

/**
 * 根入口（对应原 _layout.tsx）：
 * - 启动时初始化主题、按绑定状态建连；
 * - 令牌失效（unauthorized）时跳回配对页。
 */
const theme = useTheme();

onLaunch(() => {
  initTheme();
  ensureConnected();
});

const store = useMobileStore();
watch(
  () => store.unauthorized,
  (v) => {
    if (v) uni.reLaunch({ url: "/pages/pair/pair" });
  },
);

onShow(() => {
  // 预留：回前台时如需立即重连可在此触发
});
</script>

<!-- App.vue 模板为空：页面各自绘制 -->
<template />

<style>
/* 页面内容短于视口时，露出的是浏览器默认白底 */
html,
body,
page {
  background-color: var(--bm-bg, #0c0d10);
}
page {
  min-height: 100%;
}
</style>
