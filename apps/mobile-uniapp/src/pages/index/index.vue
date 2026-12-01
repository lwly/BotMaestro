<script setup lang="ts">
import { onLoad } from "@dcloudio/uni-app";
import { loadBinding } from "../../lib/settings";
import { useTheme } from "../../theme";

const theme = useTheme();

/** 入口重定向：有绑定 → 会话列表；无 → 配对页（App.vue onLaunch 已 ensureConnected）。 */
onLoad(() => {
  setTimeout(() => {
    if (loadBinding()) {
      uni.switchTab({ url: "/pages/sessions/sessions" });
    } else {
      uni.reLaunch({ url: "/pages/pair/pair" });
    }
  }, 300);
});
</script>

<template>
  <view class="center" :style="{ backgroundColor: theme.bg }">
    <text class="dim" :style="{ color: theme.textDim }">加载中…</text>
  </view>
</template>

<style scoped>
.center {
  flex: 1;
  align-items: center;
  justify-content: center;
}
.dim {
  font-size: 13px;
}
</style>
