<script setup lang="ts">
import { useTheme } from "../theme";
import type { ChatItem } from "../lib/store";

type Props = {
  item: Extract<ChatItem, { kind: "tool" }>;
};

const props = defineProps<Props>();
const theme = useTheme();
</script>

<template>
  <view
    class="chip"
    :style="{ backgroundColor: theme.input, borderColor: theme.border }"
  >
    <text :style="{ fontSize: '12px', color: props.item.failed ? theme.danger : theme.textDim }">
      {{ props.item.failed ? "失败" : "工具" }} {{ props.item.summary }}
    </text>
  </view>
</template>

<style scoped>
.chip {
  align-self: flex-start;
  display: flex;
  flex-direction: row;
  margin: 6px 12px 0;
  padding: 5px 10px;
  border-radius: 12px;
  border-width: 1px;
  border-style: solid;
  max-width: 88%;
}
</style>
