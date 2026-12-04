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
  // V7：soft 底 + 语义文字色（warn=重连/电脑端离线，danger=云端断开）
  const bg =
    connection === "reconnecting" || (connection === "online" && !device?.online)
      ? theme.value.warnSoft
      : theme.value.dangerSoft;
  const fg =
    connection === "reconnecting" || (connection === "online" && !device?.online)
      ? theme.value.warnText
      : theme.value.dangerText;
  return { label, bg, fg };
});
</script>

<template>
  <view v-if="banner" class="banner" :style="{ backgroundColor: banner.bg }">
    <text class="text" :style="{ color: banner.fg }">{{ banner.label }}</text>
  </view>
</template>

<style scoped>
.banner {
  padding: 6px 12px;
}
.text {
  font-size: 12px;
  text-align: center;
}
</style>
