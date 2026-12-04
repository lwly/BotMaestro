<script setup lang="ts">
import { watch } from "vue";
import { useTheme } from "../theme";
import { appToastState, dismissAppToast } from "../lib/toast";

/**
 * App 端 toast（V7 .toast）：底部浮层 + 可选动作按钮，2.6s 自动消失。
 * 挂载在各页面模板末尾；showAppToast() 触发（模块级单例状态）。
 */
const theme = useTheme();

let timer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => appToastState.current?.id,
  () => {
    if (timer !== null) clearTimeout(timer);
    if (!appToastState.current) return;
    timer = setTimeout(() => {
      timer = null;
      dismissAppToast();
    }, 2600);
  },
  { immediate: true },
);
</script>

<template>
  <view
    v-if="appToastState.current"
    class="toast"
    :style="{
      backgroundColor: theme.panel,
      borderColor: theme.borderStrong,
      boxShadow: theme.shadow,
    }"
  >
    <text class="toastText" :style="{ color: theme.text }">
      {{ appToastState.current.message }}
    </text>
    <view
      v-if="appToastState.current.action"
      class="toastAct"
      :style="{ borderColor: theme.borderStrong, backgroundColor: theme.card }"
      @click="appToastState.current.action.onAction(); dismissAppToast()"
    >
      <text class="toastActText" :style="{ color: theme.text }">
        {{ appToastState.current.action.label }}
      </text>
    </view>
    <text
      class="toastClose"
      :style="{ color: theme.textSub }"
      @click="dismissAppToast"
    >
      ✕
    </text>
  </view>
</template>

<style scoped>
.toast {
  position: fixed;
  left: 24px;
  right: 24px;
  bottom: calc(28px + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: row;
  align-items: center;
  border-width: 1px;
  border-style: solid;
  border-radius: 12px;
  padding: 10px 10px 10px 16px;
  z-index: 999;
}
.toastText {
  flex: 1;
  font-size: 13px;
  line-height: 18px;
}
.toastAct {
  flex: none;
  margin-left: 10px;
  border-width: 1px;
  border-style: solid;
  border-radius: 6px;
  padding: 6px 10px;
}
.toastActText {
  font-size: 12px;
  font-weight: 600;
}
.toastClose {
  flex: none;
  margin-left: 8px;
  font-size: 13px;
  padding: 4px;
}
</style>
