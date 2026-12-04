<script setup lang="ts">
import { useTheme } from "../../theme";
import { getBinding, logout } from "../../lib/connection";
import { useMobileStore } from "../../lib/store";

/** 我的（PRD §5.7）：设置入口、连接状态、退出登录。 */
const theme = useTheme();
const store = useMobileStore();
const binding = getBinding();

const connLabel = () =>
  store.connection === "online"
    ? "在线"
    : store.connection === "reconnecting"
      ? "重连中…"
      : "离线";

function gotoSettings(): void {
  uni.navigateTo({ url: "/pages/settings/settings" });
}

function doLogout(): void {
  logout();
  uni.reLaunch({ url: "/pages/pair/pair" });
}
</script>

<template>
  <view class="page" :style="{ backgroundColor: theme.bg }">
    <view
      class="card"
      :style="{ backgroundColor: theme.panel, borderColor: theme.border }"
    >
      <text class="deviceName" :style="{ color: theme.text }">
        {{ store.device?.deviceName ?? "未绑定" }}
      </text>
      <text class="line" :style="{ color: theme.textDim }">
        云端连接：{{ connLabel() }}
      </text>
      <text v-if="binding" class="line2" :style="{ color: theme.textDim }">
        云端地址：{{ binding.relayUrl }}
      </text>
    </view>

    <view
      class="item"
      :style="{ backgroundColor: theme.panel, borderBottomColor: theme.border }"
      @click="gotoSettings"
    >
      <text :style="{ color: theme.text, fontSize: '15px' }">设置</text>
      <text :style="{ color: theme.textDim }">›</text>
    </view>

    <view
      class="item"
      :style="{ backgroundColor: theme.panel, marginTop: 12 }"
      @click="doLogout"
    >
      <text :style="{ color: theme.dangerText, fontSize: '15px' }">退出登录</text>
    </view>
  </view>
</template>

<style scoped>
.page {
  flex: 1;
  padding: var(--status-bar-height) 16px 16px;
  box-sizing: border-box;
}
.card {
  padding: 18px 16px;
  margin-top: 16px;
  border-width: 1px;
  border-style: solid;
  border-radius: 14px;
}
.deviceName {
  font-size: 16px;
  font-weight: 600;
}
.line {
  font-size: 13px;
  margin-top: 4px;
}
.line2 {
  font-size: 12px;
  margin-top: 2px;
}
.item {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  margin-top: 12px;
  min-height: 44px;
  border-radius: 14px;
  border-bottom-width: 1px;
  border-bottom-style: solid;
}
</style>
