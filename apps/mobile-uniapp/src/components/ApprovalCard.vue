<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useTheme } from "../theme";
import type { ChatItem } from "../lib/store";

/**
 * 审批本地倒计时总时长（与桌面端 useHarnessChat 的 APPROVAL_MS 一致）。
 * 纯前端计时：超时走既有 deny RPC（resolve_approval），不改协议。
 */
const APPROVAL_MS = 120_000;

type Props = {
  item: Extract<ChatItem, { kind: "approval" }>;
  onDecide: (approvalId: string, decision: "allow_once" | "deny") => void;
  busy?: boolean;
};

const props = defineProps<Props>();
const theme = useTheme();
const expanded = ref(true);

/** 卡片本地裁决态：手动点击与超时 deny 共用单一互斥标志——
 * 任一路径先到即 settled=true，另一路径不再触发（防双裁决竞态）。 */
const settled = ref(false);

/** 超时兜底：receivedAt 缺失时以挂载时刻近似（正常路径 store 一定写入）。 */
const firstSeen = Date.now();

/** 1s 心跳驱动倒计时刷新；仅 pending 且未裁决时运转。 */
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

function startTimer(): void {
  stopTimer();
  now.value = Date.now();
  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
}
function stopTimer(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

const remainingMs = computed(() => {
  const base = props.item.receivedAt ?? firstSeen;
  return Math.max(0, APPROVAL_MS - (now.value - base));
});
/** <30s 时倒计时胶囊转 danger 色（与桌面端一致）。 */
const low = computed(() => remainingMs.value <= 30_000);
const expired = computed(
  () => props.item.status === "pending" && remainingMs.value <= 0,
);
const countdownText = computed(() => {
  const totalSec = Math.ceil(remainingMs.value / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
});

// 超时自动拒绝：与手动裁决共用 settled 互斥（桌面同规则），随后卡片折叠为 done 态。
// immediate：重进会话时收到的 pending 审批可能已超时，首次求职即需触发。
watch(
  expired,
  (val) => {
    if (val && !settled.value) {
      settled.value = true;
      props.onDecide(props.item.approvalId, "deny");
    }
  },
  { immediate: true },
);

// status 离开 pending（远端已裁决/已超时）即停表
watch(
  () => [props.item.status, props.item.receivedAt] as const,
  () => {
    if (props.item.status === "pending" && !settled.value) startTimer();
    else stopTimer();
  },
  { immediate: true },
);

onBeforeUnmount(stopTimer);

function onDecide(decision: "allow_once" | "deny"): void {
  // 互斥：已裁决 / 上层 busy / 已超时（deny 路径接管）/ 已有回执，均不再发 RPC
  if (
    settled.value ||
    props.busy ||
    expired.value ||
    props.item.status !== "pending"
  ) {
    return;
  }
  settled.value = true;
  props.onDecide(props.item.approvalId, decision);
}

/** 命令/路径摘要文案（approval.required payload 的通用提取）。 */
function summarize(payload: Record<string, unknown>): string {
  const command = payload.command ?? payload.cmd;
  if (typeof command === "string") return command;
  const path = payload.path;
  if (typeof path === "string") return path;
  try {
    return JSON.stringify(payload, null, 2).slice(0, 600);
  } catch {
    return String(payload);
  }
}
</script>

<template>
  <!-- 已处理：折叠为状态条（V7 done 态，整体弱化） -->
  <view
    v-if="item.status !== 'pending'"
    class="folded"
    :style="{ backgroundColor: theme.bg, borderColor: theme.border, opacity: 0.62 }"
  >
    <text
      :style="{
        fontSize: '12px',
        color: item.status === 'allowed' ? theme.okText : theme.dangerText,
      }"
    >
      {{ item.status === "allowed" ? "已允许 · ✓" : "已拒绝 · ✗" }}
    </text>
  </view>

  <!-- 待审批卡片：V7 warn 描边 + warnSoft 底 + 顶部 2px warn 色条 -->
  <view
    v-else
    class="card"
    :style="{ backgroundColor: theme.warnSoft, borderColor: theme.warn }"
  >
    <view class="topbar" :style="{ backgroundColor: theme.warn }" />
    <view class="head">
      <text class="title" :style="{ color: theme.warnText }" @click="expanded = !expanded">
        需要你的批准
      </text>
      <view
        class="pill"
        :style="{
          backgroundColor: low ? theme.dangerSoft : theme.card,
          borderColor: low ? theme.danger : theme.warn,
        }"
      >
        <text
          :style="{
            fontSize: '12px',
            fontWeight: '700',
            color: low ? theme.dangerText : theme.warnText,
          }"
        >
          {{ countdownText }}
        </text>
      </view>
    </view>
    <!-- 命令原文完整可见（横滚防盲批） -->
    <scroll-view
      v-if="expanded"
      scroll-x
      :scroll-y="true"
      class="codeBox"
      :style="{ backgroundColor: theme.input, borderColor: theme.border }"
    >
      <text class="code" :style="{ color: theme.text }">{{ summarize(item.payload) }}</text>
    </scroll-view>
    <text class="hint" :style="{ color: theme.textSub }">
      「允许目录」请在电脑端本会话操作；超时默认拒绝
    </text>
    <view class="actions">
      <view
        class="btn outline"
        :style="{
          borderColor: theme.danger,
          opacity: settled || busy ? 0.55 : 1,
        }"
        @click="onDecide('deny')"
      >
        <text class="btnText" :style="{ color: theme.dangerText }">拒绝</text>
      </view>
      <view
        class="btn solid"
        :style="{
          backgroundColor: theme.primary,
          opacity: settled || busy ? 0.55 : 1,
        }"
        @click="onDecide('allow_once')"
      >
        <text class="btnText" :style="{ color: theme.primaryText }">允许一次</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.card {
  margin: 8px 12px 0;
  border-radius: 12px;
  border-width: 1px;
  border-style: solid;
  padding: 12px;
}
.topbar {
  height: 2px;
  border-radius: 2px;
  margin-bottom: 10px;
}
.head {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.title {
  font-size: 14px;
  font-weight: 700;
}
.pill {
  border-width: 1px;
  border-style: solid;
  border-radius: 999px;
  padding: 2px 10px;
  min-width: 52px;
  align-items: center;
  display: flex;
  justify-content: center;
}
.codeBox {
  border-radius: 8px;
  border-width: 1px;
  border-style: solid;
  padding: 8px;
  max-height: 180px;
}
.code {
  font-size: 13px;
  font-family: monospace;
}
.hint {
  font-size: 11px;
  margin-top: 6px;
}
.actions {
  display: flex;
  flex-direction: row;
  margin-top: 10px;
}
.btn {
  flex: 1;
  min-height: 44px;
  border-radius: 10px;
  align-items: center;
  display: flex;
  justify-content: center;
}
.btn + .btn {
  margin-left: 10px;
}
.btn.outline {
  border-width: 1px;
  border-style: solid;
}
.btn.solid {
  background-color: transparent;
}
.btnText {
  font-weight: 600;
  font-size: 14px;
}
.folded {
  margin: 8px 12px 0;
  border-radius: 12px;
  border-width: 1px;
  border-style: solid;
  padding: 8px;
  align-items: center;
  display: flex;
  justify-content: center;
}
</style>
