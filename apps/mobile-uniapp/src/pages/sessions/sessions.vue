<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { syncApprovalBadge, useTheme } from "../../theme";
import ConnectionBanner from "../../components/ConnectionBanner.vue";
import Toast from "../../components/Toast.vue";
import { showAppToast } from "../../lib/toast";
import { useMobileStore, type ChatItem } from "../../lib/store";
import { getRelayClient } from "../../lib/connection";
import type { SessionSummary, BotMeta, TeamMeta } from "@botmaestro/protocol";

/** 树形列表项：项目分组头 或 会话叶子。 */
type TreeRow =
  | { kind: "project"; key: string; project: { id: string; name: string }; count: number; unreadTotal: number }
  | { kind: "session"; key: string; summary: SessionSummary };

const theme = useTheme();
const store = useMobileStore();
const collapsed = ref<Record<string, boolean>>({});
const refreshing = ref(false);
// 新建会话弹窗状态
const createOpen = ref(false);
const createProject = ref("");
const createType = ref<"bot" | "team">("bot");
const createTargetId = ref("");
const createName = ref("");
const creating = ref(false);
const createError = ref<string | null>(null);

async function refresh(): Promise<void> {
  const client = getRelayClient();
  if (!client) return;
  refreshing.value = true;
  try {
    const result = (await client.rpc("bootstrap", {})) as {
      projects: typeof store.projects;
      sessions: SessionSummary[];
    };
    store.applyBootstrap(result);
  } catch {
    /* 断线时保留旧数据 */
  } finally {
    refreshing.value = false;
  }
}

function onNameInput(e: unknown): void {
  createName.value = (e as { detail?: { value?: string } })?.detail?.value ?? "";
}

function openCreate(): void {
  createProject.value = store.projects[0]?.id ?? "";
  createType.value = "bot";
  createTargetId.value = store.bots[0]?.id ?? store.teams[0]?.id ?? "";
  createName.value = "";
  createError.value = null;
  createOpen.value = true;
}

async function submitCreate(): Promise<void> {
  const client = getRelayClient();
  if (!client || creating.value) return;
  if (!createProject.value) {
    createError.value = "请选择项目";
    return;
  }
  if (!createTargetId.value) {
    createError.value =
      createType.value === "bot" ? "还没有 Bot，请在电脑端创建" : "还没有小队，请在电脑端创建";
    return;
  }
  creating.value = true;
  createError.value = null;
  try {
    const result = (await client.rpc("session.create", {
      projectId: createProject.value,
      targetType: createType.value,
      targetId: createTargetId.value,
      ...(createName.value.trim() ? { name: createName.value.trim() } : {}),
    })) as { session: { id: string } };
    createOpen.value = false;
    await refresh();
    store.setActiveSession(result.session.id);
    showAppToast("会话已创建");
    uni.navigateTo({ url: `/pages/session/session?id=${result.session.id}` });
  } catch (err) {
    createError.value =
      err && typeof err === "object" && "message" in err
        ? String((err as { message: unknown }).message)
        : "创建失败，请重试";
  } finally {
    creating.value = false;
  }
}

function toggleCollapse(id: string): void {
  collapsed.value = { ...collapsed.value, [id]: !collapsed.value[id] };
}

function openSession(id: string): void {
  store.setActiveSession(id);
  uni.navigateTo({ url: `/pages/session/session?id=${id}` });
}

/** 项目 → 会话 分组（projects 里查不到的会话兜底「未分组」）。 */
const tree = computed<TreeRow[]>(() => {
  const byProject = new Map<string, SessionSummary[]>();
  const known = new Set(store.projects.map((p) => p.id));
  for (const s of store.sessions) {
    const pid = known.has(s.session.projectId) ? s.session.projectId : "__ungrouped__";
    const list = byProject.get(pid) ?? [];
    list.push(s);
    byProject.set(pid, list);
  }
  const rows: TreeRow[] = [];
  const pushGroup = (key: string, name: string, list: SessionSummary[]): void => {
    const unreadTotal = list.reduce((n, s) => n + (store.unread[s.session.id] ?? 0), 0);
    rows.push({
      kind: "project",
      key: `p:${key}`,
      project: { id: key, name },
      count: list.length,
      unreadTotal,
    });
    if (collapsed.value[key]) return;
    // 排序：待审批 > 置顶 > 创建时间倒序（V7：审批优先可见）
    const sorted = [...list].sort((a, b) => {
      if (a.approvalPending !== b.approvalPending) return a.approvalPending ? -1 : 1;
      if (a.session.pinned !== b.session.pinned) return a.session.pinned ? -1 : 1;
      return (b.session.createdAt ?? "").localeCompare(a.session.createdAt ?? "");
    });
    for (const s of sorted) {
      rows.push({ kind: "session", key: `s:${s.session.id}`, summary: s });
    }
  };
  for (const p of store.projects) {
    pushGroup(p.id, p.name, byProject.get(p.id) ?? []);
  }
  const rest = byProject.get("__ungrouped__");
  if (rest && rest.length > 0) pushGroup("__ungrouped__", "未分组", rest);
  return rows;
});

function lastMessageOf(sessionId: string): string | null {
  const items: ChatItem[] | undefined = store.messages[sessionId];
  if (!items || items.length === 0) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === "user" || it.kind === "assistant") {
      return it.text.slice(0, 60);
    }
    if (it.kind === "approval") return "待审批操作…";
    if (it.kind === "tool") return `执行中：${it.summary}`;
  }
  return null;
}

/** 相对时间（桌面端同风格：刚刚 / N分钟前 / N小时前 / N天前 / 日期）。 */
function relativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}-${d.getDate()}`;
}

/** Bot 会话的引擎标识（TeamMeta 无 engine 字段 → null 不显示）。 */
function engineOf(summary: SessionSummary): string | null {
  if (summary.session.targetType !== "bot") return null;
  const engine = (summary.target as BotMeta).engine;
  return typeof engine === "string" ? engine : null;
}

// 待审批 tab 角标：任一会话 approvalPending 即显示「!」（原生 API 无 warn 色圆点，降级为文字角标）
const hasPendingApproval = computed(() =>
  store.sessions.some((s) => s.approvalPending),
);
watch(hasPendingApproval, (val) => syncApprovalBadge(val));
onShow(() => syncApprovalBadge(hasPendingApproval.value));
</script>

<template>
  <view class="page" :style="{ backgroundColor: theme.bg }">
    <view
      class="header"
      :style="{ backgroundColor: theme.panel, borderBottomColor: theme.border }"
    >
      <view class="headerLeft">
        <view
          class="dot"
          :style="{
            backgroundColor:
              store.device?.online && store.connection === 'online'
                ? theme.ok
                : theme.textDim,
          }"
        />
        <text class="deviceName" :style="{ color: theme.text }">
          {{ store.device?.deviceName ?? "未绑定设备" }}
        </text>
      </view>
      <view
        class="createBtn"
        :style="{
          backgroundColor: theme.primary,
          opacity:
            store.projects.length === 0 || store.bots.length + store.teams.length === 0
              ? 0.5
              : 1,
        }"
        @click="openCreate"
      >
        <text class="createBtnText">＋ 新会话</text>
      </view>
    </view>
    <ConnectionBanner />
    <Toast />

    <scroll-view
      scroll-y
      class="list"
      :refresher-enabled="true"
      :refresher-triggered="refreshing"
      refresher-default-style="black"
      @refresherrefresh="refresh"
    >
      <template v-if="tree.length > 0">
        <view
          v-for="row in tree"
          :key="row.key"
          @click="row.kind === 'project' ? toggleCollapse(row.project.id) : openSession(row.summary.session.id)"
        >
          <!-- 项目分组头 -->
          <view
            v-if="row.kind === 'project'"
            class="projectRow"
            :style="{ backgroundColor: theme.bg, borderBottomColor: theme.border }"
          >
            <text class="caret" :style="{ color: theme.textDim }">
              {{ !collapsed[row.project.id] ? "▾" : "▸" }}
            </text>
            <text class="projectName" :style="{ color: theme.text }">
              {{ row.project.name }}
            </text>
            <view
              v-if="row.unreadTotal > 0"
              class="badge"
              :style="{ backgroundColor: theme.danger, marginRight: 6 }"
            >
              <text class="badgeText">{{ row.unreadTotal }}</text>
            </view>
            <text :style="{ color: theme.textDim, fontSize: '13px' }">{{ row.count }}</text>
          </view>

          <!-- 会话叶子 -->
          <view
            v-else
            class="sessionRow"
            :style="{
              backgroundColor: theme.card,
              borderBottomColor: theme.border,
            }"
          >
            <view style="flex: 1">
              <view class="nameRow">
                <text class="sessionName" :style="{ color: theme.text }">
                  {{ row.summary.target.name }}
                </text>
                <view
                  class="typeTag"
                  :style="{
                    backgroundColor:
                      row.summary.session.targetType === 'team' ? theme.card : theme.primary,
                    borderColor: theme.border,
                  }"
                >
                  <text
                    :style="{
                      color:
                        row.summary.session.targetType === 'team'
                          ? theme.textDim
                          : theme.primaryText,
                      fontSize: '10px',
                    }"
                  >
                    {{ row.summary.session.targetType === "team" ? "小队" : "Bot" }}
                  </text>
                </view>
                <view
                  v-if="engineOf(row.summary)"
                  class="typeTag"
                  :style="{ backgroundColor: theme.input, borderColor: theme.border }"
                >
                  <text :style="{ color: theme.textDim, fontSize: '10px' }">
                    {{ engineOf(row.summary) }}
                  </text>
                </view>
                <!-- 待审批：warn 圆点（V7 视觉，原生 tabbar 用「!」文字角标兜底） -->
                <view
                  v-if="row.summary.approvalPending"
                  class="approveDot"
                  :style="{ backgroundColor: theme.warn, boxShadow: `0 0 0 3px ${theme.warnSoft}` }"
                />
              </view>
              <text class="preview" :style="{ color: theme.textDim }">
                {{ lastMessageOf(row.summary.session.id) ?? row.summary.preview ?? "暂无消息" }}
              </text>
            </view>
            <text class="time" :style="{ color: theme.textDim }">
              {{ relativeTime(row.summary.session.createdAt) }}
            </text>
            <view
              v-if="(store.unread[row.summary.session.id] ?? 0) > 0"
              class="badge"
              :style="{ backgroundColor: theme.danger, marginLeft: 6 }"
            >
              <text class="badgeText">{{ store.unread[row.summary.session.id] }}</text>
            </view>
          </view>
        </view>
      </template>
      <view v-else class="empty">
        <text :style="{ color: theme.textDim }">暂无会话，请在电脑端创建</text>
      </view>
    </scroll-view>

    <!-- 新建会话弹窗：项目 + 类型（Bot/小队）+ 对象 + 名称（可选） -->
    <view v-if="createOpen" class="modalMask" @click="createOpen = false">
      <view
        class="modalCard"
        :style="{ backgroundColor: theme.panel, borderColor: theme.border }"
        @click.stop
      >
        <text class="modalTitle" :style="{ color: theme.text }">新建会话</text>

        <text class="label" :style="{ color: theme.textDim }">项目</text>
        <view class="chipRow">
          <view
            v-for="p in store.projects"
            :key="p.id"
            class="chip"
            :style="{
              backgroundColor: p.id === createProject ? theme.primary : theme.bg,
              borderColor: theme.border,
            }"
            @click="createProject = p.id"
          >
            <text
              :style="{
                color: p.id === createProject ? theme.primaryText : theme.text,
                fontSize: '12px',
              }"
            >
              {{ p.name }}
            </text>
          </view>
        </view>

        <text class="label" :style="{ color: theme.textDim }">类型</text>
        <view class="chipRow">
          <view
            v-for="t in ['bot', 'team'] as const"
            :key="t"
            class="chip"
            :style="{
              backgroundColor: t === createType ? theme.primary : theme.bg,
              borderColor: theme.border,
            }"
            @click="
              () => {
                createType = t;
                const first = t === 'bot' ? store.bots[0] : store.teams[0];
                createTargetId = first?.id ?? '';
              }
            "
          >
            <text
              :style="{
                color: t === createType ? theme.primaryText : theme.text,
                fontSize: '12px',
              }"
            >
              {{ t === "bot" ? "Bot" : "小队" }}
            </text>
          </view>
        </view>

        <text class="label" :style="{ color: theme.textDim }">
          {{ createType === "bot" ? "选择 Bot" : "选择小队" }}
        </text>
        <scroll-view scroll-y class="targetList">
          <text
            v-if="(createType === 'bot' ? store.bots : store.teams).length === 0"
            class="noTarget"
            :style="{ color: theme.textDim }"
          >
            {{ createType === "bot" ? "还没有 Bot" : "还没有小队" }}，请在电脑端创建
          </text>
          <view
            v-for="t in (createType === 'bot' ? store.bots : store.teams) as (BotMeta | TeamMeta)[]"
            :key="t.id"
            class="targetRow"
            :style="{ borderColor: t.id === createTargetId ? theme.primary : theme.border }"
            @click="createTargetId = t.id"
          >
            <view class="targetAvatar" :style="{ backgroundColor: theme.primary }">
              <text class="targetAvatarText">{{ t.name.slice(0, 1) }}</text>
            </view>
            <text class="targetName" :style="{ color: theme.text }">{{ t.name }}</text>
            <text v-if="t.id === createTargetId" :style="{ color: theme.primary, fontSize: '14px' }">✓</text>
          </view>
        </scroll-view>

        <text class="label" :style="{ color: theme.textDim }">
          会话名称（可选，缺省用对象名）
        </text>
        <input
          class="nameInput"
          :value="createName"
          placeholder="如：本周排期讨论"
          placeholder-style="color:#636b82"
          maxlength="100"
          :style="{
            backgroundColor: theme.bg,
            borderColor: theme.border,
            color: theme.text,
          }"
          @input="onNameInput"
        />

        <text
          v-if="createError"
          :style="{ color: theme.danger, fontSize: '12px', marginTop: '8px' }"
        >
          {{ createError }}
        </text>

        <view class="modalActions">
          <view
            class="modalBtn"
            :style="{ backgroundColor: theme.bg, borderColor: theme.border }"
            @click="createOpen = false"
          >
            <text :style="{ color: theme.text, fontSize: '14px' }">取消</text>
          </view>
          <view
            class="modalBtn"
            :style="{
              backgroundColor: theme.primary,
              borderColor: theme.primary,
              opacity: creating ? 0.6 : 1,
            }"
            @click="submitCreate"
          >
            <text
              :style="{ color: theme.primaryText, fontSize: '14px', fontWeight: '600' }"
            >
              {{ creating ? "创建中…" : "创建" }}
            </text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.page {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding-top: var(--status-bar-height);
  box-sizing: border-box;
}
.header {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom-width: 1px;
  border-bottom-style: solid;
}
.headerLeft {
  display: flex;
  flex-direction: row;
  align-items: center;
}
.dot {
  width: 10px;
  height: 10px;
  border-radius: 5px;
  margin-right: 8px;
}
.deviceName {
  font-weight: 600;
  font-size: 15px;
}
.createBtn {
  padding: 8px 12px;
  min-height: 44px;
  border-radius: 10px;
  align-items: center;
  display: flex;
  justify-content: center;
  box-sizing: border-box;
}
.createBtnText {
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
}
.list {
  flex: 1;
}
.projectRow {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 12px 14px;
  border-bottom-width: 1px;
  border-bottom-style: solid;
}
.caret {
  font-size: 11px;
  width: 12px;
}
.projectName {
  font-weight: 700;
  font-size: 15px;
  margin-left: 6px;
  flex: 1;
}
.sessionRow {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 13px 16px;
  border-bottom-width: 1px;
  border-bottom-style: solid;
  min-height: 56px;
  box-sizing: border-box;
}
.approveDot {
  width: 9px;
  height: 9px;
  border-radius: 5px;
  margin-left: 6px;
}
.nameRow {
  display: flex;
  flex-direction: row;
  align-items: center;
}
.sessionName {
  font-weight: 600;
  font-size: 15px;
}
.typeTag {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 8px;
  border-width: 1px;
  border-style: solid;
}
.preview {
  font-size: 13px;
  margin-top: 2px;
}
.time {
  font-size: 11px;
  margin-left: 8px;
}
.badge {
  min-width: 20px;
  height: 20px;
  border-radius: 10px;
  padding: 0 6px;
  align-items: center;
  justify-content: center;
  display: flex;
}
.badgeText {
  color: #ffffff;
  font-size: 11px;
}
.empty {
  margin-top: 60px;
  display: flex;
  justify-content: center;
}
.modalMask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 24px;
  z-index: 999;
}
.modalCard {
  width: 100%;
  border-radius: 12px;
  border-width: 1px;
  border-style: solid;
  padding: 18px;
}
.modalTitle {
  font-size: 16px;
  font-weight: 700;
}
.label {
  font-size: 12px;
  margin-top: 14px;
  margin-bottom: 6px;
}
.chipRow {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
}
.chip {
  padding: 6px 12px;
  border-radius: 14px;
  border-width: 1px;
  border-style: solid;
  margin-right: 8px;
  margin-bottom: 8px;
}
.targetList {
  max-height: 180px;
}
.noTarget {
  font-size: 12px;
  padding: 8px 0;
}
.targetRow {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 8px 10px;
  border-radius: 10px;
  border-width: 1px;
  border-style: solid;
  margin-bottom: 6px;
}
.targetAvatar {
  width: 28px;
  height: 28px;
  border-radius: 14px;
  align-items: center;
  justify-content: center;
  display: flex;
  margin-right: 8px;
}
.targetAvatarText {
  color: #ffffff;
  font-weight: 700;
  font-size: 13px;
}
.targetName {
  font-size: 14px;
  flex: 1;
}
.nameInput {
  border-width: 1px;
  border-style: solid;
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 14px;
}
.modalActions {
  display: flex;
  flex-direction: row;
  justify-content: flex-end;
  margin-top: 18px;
}
.modalBtn {
  padding: 8px 16px;
  border-radius: 10px;
  border-width: 1px;
  border-style: solid;
  margin-left: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
