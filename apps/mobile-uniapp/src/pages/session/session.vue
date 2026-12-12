<script setup lang="ts">
import { computed, ref } from "vue";
import { onLoad } from "@dcloudio/uni-app";
import { useTheme } from "../../theme";
import ConnectionBanner from "../../components/ConnectionBanner.vue";
import Toast from "../../components/Toast.vue";
import MessageBubble from "../../components/MessageBubble.vue";
import ToolChip from "../../components/ToolChip.vue";
import ApprovalCard from "../../components/ApprovalCard.vue";
import { useMobileStore, type ChatItem } from "../../lib/store";
import { showAppToast } from "../../lib/toast";
import { getRelayClient, refreshBootstrap } from "../../lib/connection";
import type { HistoryLine } from "@botmaestro/protocol";

/**
 * 会话详情（F-MB-04~08）：历史分页 + 流式 Markdown + 审批卡片 + 停止 + 输入区。
 * 进入页面拉 history 并 events.subscribe；离开保留未读由列表页接管。
 */
const theme = useTheme();
const store = useMobileStore();

const sessionId = ref("");
const messages = computed<ChatItem[]>(() => store.messages[sessionId.value] ?? []);
const busyTurn = computed(() => store.activeTurns[sessionId.value]);
const session = computed(() =>
  store.sessions.find((s) => s.session.id === sessionId.value),
);

const input = ref("");
const loading = ref(true);
const hasMore = ref(false);
const busy = ref(false);
const notice = ref<string | null>(null);

onLoad((query) => {
  sessionId.value = String(query?.id ?? "");
  void loadHistory();
});

async function loadHistory(before?: string): Promise<void> {
  const client = getRelayClient();
  if (!client || !sessionId.value) return;
  try {
    const result = (await client.rpc("history", {
      sessionId: sessionId.value,
      ...(before ? { before } : {}),
      limit: 50,
    })) as { lines: HistoryLine[]; hasMore: boolean };
    hasMore.value = result.hasMore;
    store.applyHistory(sessionId.value, result.lines);
    try {
      // L2：从当前水位续订，避免每次进页全量重放
      const wm = store.sseWatermark[sessionId.value] ?? "0";
      await client.rpc("events.subscribe", { since: { [sessionId.value]: wm } });
    } catch {
      /* 列表页连接层也会补订 */
    }
  } catch (err) {
    notice.value = err instanceof Error ? err.message : "加载历史失败";
  } finally {
    loading.value = false;
  }
}

async function send(): Promise<void> {
  const text = input.value.trim();
  if (!text || busy.value) return;
  const client = getRelayClient();
  if (!client) {
    notice.value = "云端未连接，请稍后再试";
    return;
  }
  busy.value = true;
  notice.value = null;
  // 仍是默认名（= 对象名）时，电脑端会以首句摘要改名；发完拉一次列表同步标题
  const untitled = session.value?.session.name === session.value?.target.name;
  try {
    store.markSent(sessionId.value, text);
    input.value = "";
    const result = (await client.rpc("send_message", {
      sessionId: sessionId.value,
      text,
    })) as { turnId: string };
    store.markBusyTurn(sessionId.value, result.turnId);
    if (untitled) void refreshBootstrap();
  } catch (err) {
    notice.value = err instanceof Error ? err.message : "发送失败";
  } finally {
    busy.value = false;
  }
}

async function stop(): Promise<void> {
  const client = getRelayClient();
  if (!client || !busyTurn.value) return;
  try {
    await client.rpc("interrupt", { turnId: busyTurn.value });
    store.markBusyTurn(sessionId.value, null);
  } catch (err) {
    notice.value = err instanceof Error ? err.message : "停止失败";
  }
}

/** 审批防重入：同一 approvalId 只发一次裁决 RPC（页面级兜底，与卡片 settled 双保险）。 */
const decidedApprovalIds = ref(new Set<string>());

async function decide(
  approvalId: string,
  decision: "allow_once" | "deny",
): Promise<void> {
  const client = getRelayClient();
  if (!client || decidedApprovalIds.value.has(approvalId)) return;
  decidedApprovalIds.value.add(approvalId);
  try {
    await client.rpc("resolve_approval", { approvalId, decision });
    showAppToast(decision === "deny" ? "已拒绝" : "已允许一次");
  } catch (err) {
    // RPC 失败 → 释放守卫，允许重试或超时 deny 接管（防 approvalId 永久锁死）
    decidedApprovalIds.value.delete(approvalId);
    notice.value = err instanceof Error ? err.message : "审批操作失败";
  }
}

function loadMore(): void {
  // 以当前水位往前翻 50 条作为 before 游标（sseId 为单调数字串）
  const wm = Number.parseInt(store.sseWatermark[sessionId.value] ?? "1", 10);
  const earliest = wm - 50;
  if (earliest < 1) return;
  void loadHistory(String(earliest));
}

function onTextInput(e: unknown): void {
  input.value = (e as { detail?: { value?: string } })?.detail?.value ?? "";
}

function goBack(): void {
  uni.navigateBack({ delta: 1 });
}
</script>

<template>
  <view class="page" :style="{ backgroundColor: theme.bg }">
    <view
      class="topBar"
      :style="{ backgroundColor: theme.bg, borderBottomColor: theme.border }"
    >
      <view class="backBtn" aria-label="返回" @click="goBack">
        <text class="backIcon" :style="{ color: theme.text }">‹</text>
      </view>
      <view class="topCenter">
        <text class="topTitle" :style="{ color: theme.text }">
          {{ session?.session.name ?? "会话" }}
        </text>
        <text
          v-if="session && session.session.targetType === 'team' && 'memberBotIds' in session.target"
          class="topSub"
          :style="{ color: theme.textDim }"
        >
          队长 {{ session.target.name }} · {{ String(session.target.memberBotIds.length) }} 名成员
        </text>
      </view>
      <view style="width: 44px" />
    </view>
    <ConnectionBanner />
    <Toast />

    <text
      v-if="notice"
      class="notice"
      :style="{ color: theme.warn }"
    >
      {{ notice }}
    </text>

    <view class="body">
      <view v-if="loading" class="loading">
        <text :style="{ color: theme.textDim }">加载中…</text>
      </view>
      <scroll-view
        v-else
        scroll-y
        class="list"
        :scroll-into-view="'bottom-anchor'"
        scroll-with-animation
      >
        <view v-if="hasMore" class="loadMore" @click="loadMore">
          <text :style="{ color: theme.textDim, fontSize: '13px' }">加载更早的消息</text>
        </view>
        <view v-if="messages.length === 0" class="empty">
          <text :style="{ color: theme.textDim }">还没有消息，发送第一条指令吧</text>
        </view>
        <template v-for="item in messages" :key="item.key">
          <ToolChip v-if="item.kind === 'tool'" :item="item" />
          <ApprovalCard
            v-else-if="item.kind === 'approval'"
            :item="item"
            :busy="busy"
            :on-decide="decide"
          />
          <text
            v-else-if="item.kind === 'system'"
            class="systemNote"
            :style="{ color: theme.textDim }"
          >
            {{ item.text }}
          </text>
          <MessageBubble v-else :item="item" />
          <view :id="'bottom-anchor'" style="height: 1px" />
        </template>
      </scroll-view>

      <view class="inputBar" :style="{ backgroundColor: theme.bg }">
        <!-- V8 输入卡：圆角 24 卡片内嵌输入与发送，与桌面端 composer 同构 -->
        <view
          class="composer"
          :style="{ backgroundColor: theme.card, borderColor: theme.borderStrong }"
        >
          <textarea
            class="input"
            :value="input"
            :placeholder="busyTurn ? '生成中…' : '输入消息…'"
            :placeholder-style="`color:${theme.textSub}`"
            :disabled="Boolean(busyTurn) || busy"
            :maxlength="-1"
            auto-height
            :style="{ color: theme.text }"
            @input="onTextInput"
          />
          <!-- 停止：生成中才出现，描边圆钮 -->
          <view
            v-if="busyTurn"
            class="stopBtn"
            :style="{ borderColor: theme.borderStrong }"
            @click="stop"
          >
            <view class="stopIcon" :style="{ backgroundColor: theme.text }" />
          </view>
          <!-- 发送：单色反相圆钮 -->
          <view
            class="sendBtn"
            :style="{
              backgroundColor:
                input.trim() && !busyTurn && !busy ? theme.primary : theme.input,
            }"
            @click="send"
          >
            <text
              class="sendIcon"
              :style="{
                color:
                  input.trim() && !busyTurn ? theme.primaryText : theme.textDim,
              }"
            >
              ↑
            </text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.page {
  height: 100vh;
  display: flex;
  flex-direction: column;
  padding-top: var(--status-bar-height);
  box-sizing: border-box;
}
.topBar {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 4px 8px;
  min-height: 52px;
  border-bottom-width: 1px;
  border-bottom-style: solid;
}
.backBtn {
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.backIcon {
  font-size: 30px;
  line-height: 30px;
  margin-top: -4px;
}
.topCenter {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.topTitle {
  font-weight: 600;
  font-size: 16px;
}
.topSub {
  font-size: 11px;
  margin-top: 1px;
}
.notice {
  font-size: 12px;
  padding: 6px 16px;
}
.systemNote {
  display: block;
  text-align: center;
  font-size: 12px;
  padding: 10px 24px 0;
}
.body {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.loading {
  flex: 1;
  align-items: center;
  justify-content: center;
  display: flex;
}
.list {
  flex: 1;
  padding-bottom: 12px;
}
.loadMore {
  padding: 12px;
  align-items: center;
  display: flex;
  justify-content: center;
}
.empty {
  margin-top: 80px;
  display: flex;
  justify-content: center;
}
.inputBar {
  padding: 6px 12px calc(10px + env(safe-area-inset-bottom));
}
.composer {
  display: flex;
  flex-direction: row;
  align-items: flex-end;
  border-width: 1px;
  border-style: solid;
  border-radius: 24px;
  padding: 6px 6px 6px 16px;
}
.input {
  flex: 1;
  min-height: 24px;
  max-height: 120px;
  padding: 9px 0;
  font-size: 15px;
  line-height: 22px;
  background-color: transparent;
}
.stopBtn {
  border-width: 1px;
  border-style: solid;
  border-radius: 20px;
  width: 40px;
  height: 40px;
  margin-left: 6px;
  align-items: center;
  justify-content: center;
  display: flex;
}
.stopIcon {
  width: 11px;
  height: 11px;
  border-radius: 2px;
}
.sendBtn {
  width: 40px;
  height: 40px;
  border-radius: 20px;
  margin-left: 6px;
  align-items: center;
  justify-content: center;
  display: flex;
}
.sendIcon {
  font-size: 18px;
  font-weight: 700;
}
</style>
