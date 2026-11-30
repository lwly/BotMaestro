<script setup lang="ts">
import { ref } from "vue";
import { useTheme } from "../../theme";
import { applyRelayUrlChange } from "../../lib/connection";
import {
  getNotificationPref,
  setNotificationPref,
  getRelayOverride,
  setRelayOverride,
  clearRelayOverride,
} from "../../lib/settings";

/** 设置页（F-MB-10）：通知开关、云端地址、退出登录。 */
const theme = useTheme();
const notifications = ref(getNotificationPref());
const relayUrl = ref(getRelayOverride() ?? "");
const saved = ref<string | null>(null);
const errorSaved = ref<string | null>(null);

function toggleNotifications(e: unknown): void {
  const v = Boolean((e as { detail?: { value?: boolean | string } })?.detail?.value);
  notifications.value = v;
  setNotificationPref(v);
}

function onRelayInput(e: unknown): void {
  relayUrl.value = (e as { detail?: { value?: string } })?.detail?.value ?? "";
  saved.value = null;
}

function saveRelayUrl(): void {
  const url = relayUrl.value.trim();
  if (url !== "" && !/^(ws|wss|http|https):\/\/.+/.test(url)) {
    saved.value = null;
    errorSaved.value = "地址需以 ws://、wss://、http:// 或 https:// 开头";
    return;
  }
  setRelayOverride(url);
  // 已绑定时按新地址立即重连（未绑定则配对时生效）
  applyRelayUrlChange();
  saved.value =
    url === "" ? "已恢复默认云端地址" : "已保存，云端地址已切换";
  errorSaved.value = null;
}

function resetRelayUrl(): void {
  clearRelayOverride();
  relayUrl.value = "";
  errorSaved.value = null;
  applyRelayUrlChange();
  saved.value = "已恢复默认云端地址";
}

function goBack(): void {
  uni.navigateBack({ delta: 1 });
}
</script>

<template>
  <view class="page" :style="{ backgroundColor: theme.bg }">
    <view
      class="row"
      :style="{ backgroundColor: theme.card, borderBottomColor: theme.border }"
    >
      <view class="backBtn" @click="goBack">
        <text :style="{ color: theme.primary, fontSize: '15px' }">‹ 返回</text>
      </view>
      <text class="pageTitle" :style="{ color: theme.text }">设置</text>
      <view style="width: 40px" />
    </view>

    <view
      class="row"
      :style="{ backgroundColor: theme.card, borderBottomColor: theme.border }"
    >
      <text class="rowTitle" :style="{ color: theme.text }">应用内通知</text>
      <switch
        :checked="notifications"
        color="#2563eb"
        @change="toggleNotifications"
      />
    </view>

    <view
      class="row"
      :style="{ backgroundColor: theme.card, borderBottomColor: theme.border }"
    >
      <text class="rowTitle" :style="{ color: theme.text }">外观</text>
      <text :style="{ color: theme.textDim, fontSize: '13px' }">跟随系统</text>
    </view>

    <view class="section">
      <text class="hint" :style="{ color: theme.textDim }">
        云端中转地址（远程部署时修改，如 wss://relay.example.com/ws；带门禁参数的部署需连同 ?sharecode=... 一起填）
      </text>
      <input
        class="input"
        :value="relayUrl"
        placeholder="ws://127.0.0.1:8790/ws"
        placeholder-style="color:#9aa0a6"
        :style="{
          color: theme.text,
          backgroundColor: theme.card,
          borderColor: theme.border,
        }"
        @input="onRelayInput"
      />
      <view class="saveBtn" :style="{ backgroundColor: theme.primary }" @click="saveRelayUrl">
        <text class="saveBtnText">保存云端地址</text>
      </view>
      <view
        class="resetBtn"
        :style="{ borderColor: theme.border }"
        @click="resetRelayUrl"
      >
        <text :style="{ color: theme.textDim, fontSize: '13px' }">
          恢复默认（ws://127.0.0.1:8790/ws）
        </text>
      </view>
      <text v-if="saved" :style="{ color: theme.ok, fontSize: '13px', marginTop: 8 }">
        {{ saved }}
      </text>
      <text
        v-if="errorSaved"
        :style="{ color: theme.danger, fontSize: '13px', marginTop: 8 }"
      >
        {{ errorSaved }}
      </text>
    </view>

    <view class="section">
      <text class="footnote" :style="{ color: theme.textDim }">
        BotMaestro 手机指挥端 v0.0.1 · 执行、审批与 CLI 均在电脑端本机完成，云端只做透传
      </text>
    </view>
  </view>
</template>

<style scoped>
.page {
  flex: 1;
  min-height: 100vh;
  min-height: 100dvh;
  /* 自定义导航：内容避让状态栏 */
  padding-top: var(--status-bar-height);
  box-sizing: border-box;
}
.row {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 15px 16px;
  border-bottom-width: 1px;
  border-bottom-style: solid;
}
.backBtn {
  width: 60px;
}
.pageTitle {
  font-weight: 600;
  font-size: 16px;
}
.rowTitle {
  font-size: 15px;
}
.section {
  padding: 18px 16px 8px;
}
.hint {
  font-size: 13px;
  margin-bottom: 8px;
}
.input {
  box-sizing: border-box;
  width: 100%;
  border-width: 1px;
  border-style: solid;
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 14px;
}
.saveBtn {
  margin-top: 12px;
  padding: 12px 0;
  border-radius: 10px;
  align-items: center;
  justify-content: center;
  display: flex;
}
.saveBtnText {
  color: #ffffff;
  font-weight: 600;
}
.resetBtn {
  margin-top: 10px;
  padding: 10px 0;
  border-radius: 10px;
  border-width: 1px;
  border-style: solid;
  align-items: center;
  justify-content: center;
  display: flex;
}
.footnote {
  font-size: 12px;
}
</style>
