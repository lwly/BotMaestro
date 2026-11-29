<script setup lang="ts">
import { onLoad } from "@dcloudio/uni-app";
import { loadBinding } from "../../lib/settings";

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
  <view class="center">
    <text class="dim">加载中…</text>
  </view>
</template>

<style scoped>
.center {
  flex: 1;
  align-items: center;
  justify-content: center;
  background-color: #101214;
}
.dim {
  color: #9aa0a6;
  font-size: 13px;
}
</style>
