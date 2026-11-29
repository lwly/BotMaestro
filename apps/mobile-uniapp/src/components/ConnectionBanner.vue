<script setup lang="ts">
import { computed } from "vue";
import { useTheme } from "../theme";
import { useMobileStore } from "../lib/store";

/** 顶部连接状态横幅（F-MB-09）：在线（隐藏）/ 重连中 / 离线或电脑端离线。 */
const theme = useTheme();
const store = useMobileStore();

const banner = computed(() => {
  const connection = store.connection;
  const device = store.device;
  if (connection === "online" && device?.online) return null;
  const label =
    connection !== "online"
      ? connection === "reconnecting"
        ? "云端连接中断，正在重连…（恢复后自动补发消息）"
        : "云端未连接"
      : !device?.online
        ? "电脑端离线（Harness 未运行）"
        : null;
  if (!label) return null;
  const bg =
    connection === "online"
      ? theme.value.warn
      : connection === "reconnecting"
        ? theme.value.warn
        : theme.value.danger;
  return { label, bg };
});
</script>

<template>
  <view v-if="banner" class="banner" :style="{ backgroundColor: banner.bg }">
    <text class="text">{{ banner.label }}</text>
  </view>
</template>

<style scoped>
.banner {
  padding: 6px 12px;
}
.text {
  color: #ffffff;
  font-size: 12px;
  text-align: center;
}
</style>
