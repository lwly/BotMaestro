<script setup lang="ts">
import { computed } from "vue";
import { useTheme } from "../theme";
import { mdToHtml } from "../lib/markdown";
import type { ChatItem } from "../lib/store";

type Props = {
  item: Extract<ChatItem, { kind: "user" }> | Extract<ChatItem, { kind: "assistant" }>;
};

const props = defineProps<Props>();
const theme = useTheme();

const isUser = computed(() => props.item.kind === "user");
const mdHtml = computed(() =>
  props.item.kind === "assistant" ? mdToHtml(props.item.text, theme.value.text) : "",
);
</script>

<template>
  <!-- V8：用户为右侧中性灰胶囊；助手无气泡，正文铺满阅读宽度 -->
  <view class="row" :class="isUser ? 'rowUser' : 'rowBot'">
    <view
      v-if="isUser"
      class="bubble"
      :style="{ backgroundColor: theme.userBubble }"
    >
      <text class="userText" :style="{ color: theme.text }">{{ item.text }}</text>
    </view>
    <view v-else class="bot">
      <rich-text class="md" :nodes="mdHtml" />
      <text
        v-if="item.kind === 'assistant' && item.streaming"
        class="cursor"
        :style="{ color: theme.textSub }"
      >▍</text>
      <text
        v-if="item.kind === 'assistant' && item.failedMessage"
        class="failed"
        :style="{ color: theme.dangerText }"
      >
        {{ item.failedMessage }}
      </text>
    </view>
  </view>
</template>

<style scoped>
.row {
  display: flex;
  flex-direction: row;
  padding: 0 16px;
  margin-top: 18px;
}
.rowUser {
  justify-content: flex-end;
}
.rowBot {
  justify-content: flex-start;
}
.bubble {
  max-width: 82%;
  padding: 10px 16px;
  border-radius: 20px;
}
.bot {
  flex: 1;
  min-width: 0;
}
.userText {
  font-size: 15px;
  line-height: 22px;
}
.md {
  font-size: 15px;
  line-height: 1.65;
}
.cursor {
  font-size: 13px;
}
.failed {
  display: block;
  font-size: 13px;
  margin-top: 6px;
}
</style>
