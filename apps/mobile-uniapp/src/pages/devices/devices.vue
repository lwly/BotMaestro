<script setup lang="ts">
import { computed } from "vue";
import { useTheme } from "../../theme";
import { getBinding, getRelayClient, logout } from "../../lib/connection";
import { httpPost } from "../../lib/connection";
import { useMobileStore } from "../../lib/store";

/** 设备页（F-MB-02）：当前绑定电脑端、在线状态、解绑/重新配对。 */
const theme = useTheme();
const store = useMobileStore();

const online = computed(() => store.device?.online && store.connection === "online");

async function unbind(): Promise<void> {
  // 云端解绑：REST（凭 token），失败也本地退出（token 失效由云端重启/超时兜底）
  const client = getRelayClient();
  const binding = getBinding();
  if (client && binding) {
    try {
      await client.rpc("unbind", {});
    } catch {
      /* 电脑端不在线时仍通知云端解绑 */
    }
    try {
      // relayUrl 形如 ws(s)://host[:port]/ws[?query]：拆出查询串（反代门禁参数）
      const qi = binding.relayUrl.indexOf("?");
      const query = qi >= 0 ? binding.relayUrl.slice(qi) : "";
      const wsUrl = qi >= 0 ? binding.relayUrl.slice(0, qi) : binding.relayUrl;
      const httpBase = wsUrl
        .replace(/^ws/, "http")
        .replace(/\/ws\/?$/, "")
        .replace(/\/$/, "");
      await httpPost(`${httpBase}/binding/unbind${query}`, {
        mobileToken: binding.mobileToken,
      });
    } catch {
      /* 网络失败时仍本地退出 */
    }
  }
  logout();
  uni.reLaunch({ url: "/pages/pair/pair" });
}

function repair(): void {
  uni.navigateTo({ url: "/pages/pair/pair" });
}
</script>

<template>
  <view class="page" :style="{ backgroundColor: theme.bg }">
    <view
      class="row"
      :style="{ backgroundColor: theme.panel, borderColor: theme.border }"
    >
      <view class="avatar" :style="{ backgroundColor: online ? theme.ok : theme.textDim }">
        <text>PC</text>
      </view>
      <view class="info">
        <text class="deviceName" :style="{ color: theme.text }">
          {{ store.device?.deviceName ?? "未绑定设备" }}
        </text>
        <text class="status" :style="{ color: theme.textDim }">
          {{ store.device ? (online ? "在线（Harness 运行中）" : "离线") : "尚未配对" }}
        </text>
      </view>
    </view>

    <view class="actions">
      <view class="btn" :style="{ backgroundColor: theme.primary }" @click="repair">
        <text class="btnTextPrimary" :style="{ color: theme.primaryText }">+ 添加设备（重新配对）</text>
      </view>
      <view
        class="btn"
        :style="{
          backgroundColor: theme.panel,
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: theme.danger,
        }"
        @click="unbind"
      >
        <text class="btnTextDanger" :style="{ color: theme.dangerText }">解绑当前设备</text>
      </view>
    </view>

    <view class="noteCard" :style="{ backgroundColor: theme.panel, borderColor: theme.border }">
      <text class="noteTitle" :style="{ color: theme.text }">说明</text>
      <text class="noteLine" :style="{ color: theme.textDim }">
        · 执行、审批与 CLI 全部在电脑端本机完成，手机端只做远程指挥。
      </text>
      <text class="noteLine" :style="{ color: theme.textDim }">
        · 解绑后本机配对码立即失效，需在电脑端重新生成配对码再配对。
      </text>
    </view>
  </view>
</template>

<style scoped>
.page {
  flex: 1;
  padding: var(--status-bar-height) 16px 16px;
  box-sizing: border-box;
}
.row {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 16px;
  margin-top: 16px;
  border-radius: 14px;
  border-width: 1px;
  border-style: solid;
}
.avatar {
  width: 44px;
  height: 44px;
  border-radius: 22px;
  align-items: center;
  justify-content: center;
  display: flex;
}
.avatar text {
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
}
.info {
  flex: 1;
  margin-left: 12px;
}
.deviceName {
  font-weight: 600;
  font-size: 15px;
}
.status {
  font-size: 12px;
  margin-top: 2px;
}
.actions {
  padding: 16px 0;
}
.btn {
  padding: 12px 0;
  border-radius: 10px;
  align-items: center;
  justify-content: center;
  display: flex;
  margin-bottom: 12px;
}
.btnTextPrimary {
  font-weight: 600;
}
.btnTextDanger {
  font-weight: 600;
}
.noteCard {
  margin-top: 8px;
  border-width: 1px;
  border-style: solid;
  border-radius: 14px;
  padding: 14px 16px;
}
.noteTitle {
  font-size: 14px;
  font-weight: 600;
}
.noteLine {
  font-size: 12px;
  line-height: 20px;
  margin-top: 6px;
}
</style>
