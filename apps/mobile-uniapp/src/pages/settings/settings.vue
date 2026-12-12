<script setup lang="ts">
import { ref } from "vue";
import { setAppTheme, useTheme, useThemePref } from "../../theme";
import { applyRelayUrlChange } from "../../lib/connection";
import {
  getNotificationPref,
  setNotificationPref,
  setRelayOverride,
  clearRelayOverride,
  resolveRelayWsUrl,
  type ThemePref,
} from "../../lib/settings";

/** 设置页（F-MB-10）：通知开关、外观、云端地址。 */
const theme = useTheme();
const themePref = useThemePref();
const themeChoices: { id: ThemePref; label: string }[] = [
  { id: "system", label: "系统" },
  { id: "light", label: "浅色" },
  { id: "dark", label: "深色" },
];
const notifications = ref(getNotificationPref());
const relayUrl = ref(resolveRelayWsUrl());
const saved = ref<string | null>(null);
const errorSaved = ref<string | null>(null);

function toggleNotifications(e: unknown): void {
  const v = Boolean((e as { detail?: { value?: boolean | string } })?.detail?.value);
  notifications.value = v;
  setNotificationPref(v);
}

function onRelayInput(): void {
  // v-model 已同步 relayUrl，这里仅在输入时清除保存/报错提示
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
  relayUrl.value = resolveRelayWsUrl();
  errorSaved.value = null;
  applyRelayUrlChange();
  saved.value = "已恢复默认云端地址";
}

/** 兜底：内嵌输入框软键盘弹不出（小窗/外接键盘残留）时，用系统弹窗填写。 */
function fillByModal(): void {
  uni.showModal({
    title: "云端中转地址",
    editable: true,
    content: relayUrl.value,
    placeholderText: "https://…/?sharecode=…（留空即恢复默认）",
    success: (res) => {
      if (!res.confirm) return;
      relayUrl.value = String(res.content ?? "").trim();
      saveRelayUrl();
    },
  });
}

function goBack(): void {
  uni.navigateBack({ delta: 1 });
}
</script>

<template>
  <view class="page" :style="{ backgroundColor: theme.bg }">
    <view
      class="row"
      :style="{ backgroundColor: theme.panel, borderBottomColor: theme.border }"
    >
      <view class="backBtn" @click="goBack">
        <text :style="{ color: theme.accentText, fontSize: '15px' }">‹ 返回</text>
      </view>
      <text class="pageTitle" :style="{ color: theme.text }">设置</text>
      <view style="width: 40px" />
    </view>

    <view
      class="row"
      :style="{ backgroundColor: theme.panel, borderBottomColor: theme.border }"
    >
      <text class="rowTitle" :style="{ color: theme.text }">应用内通知</text>
      <switch
        :checked="notifications"
        :color="theme.primary"
        @change="toggleNotifications"
      />
    </view>

    <view
      class="row"
      :style="{ backgroundColor: theme.panel, borderBottomColor: theme.border }"
    >
      <text class="rowTitle" :style="{ color: theme.text }">外观</text>
      <view class="seg" :style="{ borderColor: theme.border, backgroundColor: theme.input }">
        <view
          v-for="opt in themeChoices"
          :key="opt.id"
          class="segItem"
          :style="{
            backgroundColor: themePref === opt.id ? theme.primary : 'transparent',
          }"
          @click="setAppTheme(opt.id)"
        >
          <text
            :style="{
              color: themePref === opt.id ? theme.primaryText : theme.textDim,
              fontSize: '12px',
            }"
          >{{ opt.label }}</text>
        </view>
      </view>
    </view>

    <view class="section">
      <text class="hint" :style="{ color: theme.textDim }">
        云端中转地址（远程部署时修改，如 wss://relay.example.com/ws；带门禁参数的部署需连同 ?sharecode=... 一起填）
      </text>
      <input
        class="input"
        v-model="relayUrl"
        placeholder="ws://127.0.0.1:8790/ws"
        :placeholder-style="`color:${theme.textSub}`"
        :style="{
          color: theme.text,
          backgroundColor: theme.input,
          borderColor: theme.border,
        }"
        @input="onRelayInput"
      />
      <view class="saveBtn" :style="{ backgroundColor: theme.primary }" @click="saveRelayUrl">
        <text class="saveBtnText" :style="{ color: theme.primaryText }">保存云端地址</text>
      </view>
      <view
        class="resetBtn"
        :style="{ borderColor: theme.borderStrong }"
        @click="resetRelayUrl"
      >
        <text :style="{ color: theme.textDim, fontSize: '13px' }">
          恢复默认（ws://127.0.0.1:8790/ws）
        </text>
      </view>
      <view class="modalFill" @click="fillByModal">
        <text :style="{ color: theme.accentText, fontSize: '13px' }">
          键盘弹不出来？点此用弹窗填写
        </text>
      </view>
      <text v-if="saved" :style="{ color: theme.okText, fontSize: '13px', marginTop: 8 }">
        {{ saved }}
      </text>
      <text
        v-if="errorSaved"
        :style="{ color: theme.dangerText, fontSize: '13px', marginTop: 8 }"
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
  min-height: 44px;
  display: flex;
  align-items: center;
}
.pageTitle {
  font-weight: 600;
  font-size: 16px;
}
.rowTitle {
  font-size: 15px;
}
.seg {
  display: flex;
  flex-direction: row;
  border-width: 1px;
  border-style: solid;
  border-radius: 8px;
  overflow: hidden;
}
.segItem {
  padding: 0 10px;
  min-width: 44px;
  min-height: 44px;
  align-items: center;
  justify-content: center;
  display: flex;
  box-sizing: border-box;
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
  /* uni-input 默认 height:1.4em。border-box 再加上下 padding 会把内部 input 挤成 0 高，点不中。 */
  height: 44px;
  min-height: 44px;
  border-width: 1px;
  border-style: solid;
  border-radius: 10px;
  padding: 0 12px;
  font-size: 14px;
}
.saveBtn {
  margin-top: 12px;
  padding: 0 16px;
  min-height: 44px;
  border-radius: 12px;
  align-items: center;
  justify-content: center;
  display: flex;
}
.saveBtnText {
  font-weight: 600;
}
.resetBtn {
  margin-top: 10px;
  padding: 0 16px;
  min-height: 44px;
  border-radius: 12px;
  border-width: 1px;
  border-style: solid;
  align-items: center;
  justify-content: center;
  display: flex;
}
.modalFill {
  margin-top: 10px;
  align-items: center;
  justify-content: center;
  display: flex;
}
.footnote {
  font-size: 12px;
}
</style>
