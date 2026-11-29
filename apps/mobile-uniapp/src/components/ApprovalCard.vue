<script setup lang="ts">
import { ref } from "vue";
import { useTheme } from "../theme";
import type { ChatItem } from "../lib/store";

type Props = {
  item: Extract<ChatItem, { kind: "approval" }>;
  onDecide: (approvalId: string, decision: "allow_once" | "deny") => void;
  busy?: boolean;
};

const props = defineProps<Props>();
const theme = useTheme();
const expanded = ref(true);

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
  <!-- 已处理：折叠为状态条 -->
  <view
    v-if="item.status !== 'pending'"
    class="folded"
    :style="{ backgroundColor: theme.bg, borderColor: theme.border }"
  >
    <text :style="{ fontSize: '12px', color: theme.textDim }">
      {{ item.status === "allowed" ? "已允许 · ✓" : "已拒绝 · ✗" }}
    </text>
  </view>

  <!-- 待审批卡片：命令原文完整可见（横滚防盲批） -->
  <view
    v-else
    class="card"
    :style="{ backgroundColor: theme.card, borderColor: theme.warn }"
  >
    <text class="title" :style="{ color: theme.warn }" @click="expanded = !expanded">
      需要你的批准
    </text>
    <scroll-view
      v-if="expanded"
      scroll-x
      :scroll-y="true"
      class="codeBox"
      :style="{ backgroundColor: theme.bg, borderColor: theme.border }"
    >
      <text class="code" :style="{ color: theme.text }">{{ summarize(item.payload) }}</text>
    </scroll-view>
    <view class="actions">
      <view
        class="btn"
        :style="{ backgroundColor: theme.ok }"
        @click="props.onDecide(item.approvalId, 'allow_once')"
      >
        <text class="btnText">允许一次</text>
      </view>
      <view
        class="btn"
        :style="{ backgroundColor: theme.danger }"
        @click="props.onDecide(item.approvalId, 'deny')"
      >
        <text class="btnText">拒绝</text>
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
.title {
  font-size: 14px;
  font-weight: 700;
  margin-bottom: 8px;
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
.actions {
  display: flex;
  flex-direction: row;
  margin-top: 10px;
}
.btn {
  flex: 1;
  padding: 10px 0;
  border-radius: 10px;
  align-items: center;
  display: flex;
  justify-content: center;
}
.btn + .btn {
  margin-left: 10px;
}
.btnText {
  color: #ffffff;
  font-weight: 600;
}
</style>
