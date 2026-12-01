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
  <view
    class="row"
    :style="{ justifyContent: isUser ? 'flex-end' : 'flex-start' }"
  >
    <view
      class="bubble"
      :style="{
        backgroundColor: isUser ? theme.userBubble : theme.botBubble,
        borderWidth: isUser ? 0 : 1,
        borderColor: isUser ? 'transparent' : theme.border,
      }"
    >
      <text v-if="isUser" class="userText">{{ item.text }}</text>
      <template v-else>
        <rich-text class="md" :nodes="mdHtml" />
        <text
          v-if="item.kind === 'assistant' && item.streaming"
          class="cursor"
          :style="{ color: theme.textDim }"
        >▍</text>
        <text
          v-if="item.kind === 'assistant' && item.failedMessage"
          class="failed"
          :style="{ color: theme.danger }"
        >
          ⚠ {{ item.failedMessage }}
        </text>
      </template>
    </view>
  </view>
</template>

<style scoped>
.row {
  display: flex;
  flex-direction: row;
  padding: 0 14px;
  margin-top: 8px;
}
.bubble {
  max-width: 86%;
  border-radius: 12px;
  padding: 10px 13px;
}
.userText {
  color: #ffffff;
  font-size: 15px;
  line-height: 21px;
}
.md {
  font-size: 15px;
}
.cursor {
  color: #9aa0a6;
  font-size: 13px;
}
.failed {
  font-size: 13px;
  margin-top: 4px;
}
</style>
