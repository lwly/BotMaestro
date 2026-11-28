import { useCallback, useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  RefreshControl,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  StyleSheet,
} from "react-native";
import { useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { themeFor } from "../../src/theme";
import { ConnectionBanner } from "../../src/components/ConnectionBanner";
import { useMobileStore } from "../../src/lib/store";
import { getRelayClient } from "../../src/lib/connection";
import type { SessionSummary } from "@botmaestro/protocol";
import type { BotMeta, TeamMeta } from "@botmaestro/protocol";

/** 树形列表项：项目分组头 或 会话叶子。 */
type TreeRow =
  | { kind: "project"; key: string; project: { id: string; name: string }; count: number; unreadTotal: number }
  | { kind: "session"; key: string; summary: SessionSummary };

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

/** 会话页（F-MB-03）：项目树形结构 —— 项目分组（可折叠）→ 会话叶子（类型徽标/摘要/未读/审批红标）。 */
export default function SessionsPage(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const connection = useMobileStore((s) => s.connection);
  const device = useMobileStore((s) => s.device);
  const projects = useMobileStore((s) => s.projects);
  const sessions = useMobileStore((s) => s.sessions);
  const unread = useMobileStore((s) => s.unread);
  const messages = useMobileStore((s) => s.messages);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  // 新建会话弹窗状态
  const [createOpen, setCreateOpen] = useState(false);
  const [createProject, setCreateProject] = useState<string>("");
  const [createType, setCreateType] = useState<"bot" | "team">("bot");
  const [createTargetId, setCreateTargetId] = useState<string>("");
  const [createName, setCreateName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const bots = useMobileStore((s) => s.bots);
  const teams = useMobileStore((s) => s.teams);

  const refresh = useCallback(async (): Promise<void> => {
    const client = getRelayClient();
    if (!client) return;
    setRefreshing(true);
    try {
      const result = (await client.rpc("bootstrap", {})) as {
        projects: typeof projects;
        sessions: SessionSummary[];
      };
      useMobileStore.getState().applyBootstrap(result);
    } catch {
      /* 断线时保留旧数据 */
    } finally {
      setRefreshing(false);
    }
  }, []);

  const openCreate = (): void => {
    setCreateProject(projects[0]?.id ?? "");
    setCreateType("bot");
    setCreateTargetId(bots[0]?.id ?? teams[0]?.id ?? "");
    setCreateName("");
    setCreateError(null);
    setCreateOpen(true);
  };

  const submitCreate = useCallback(async (): Promise<void> => {
    const client = getRelayClient();
    if (!client || creating) return;
    if (!createProject) {
      setCreateError("请选择项目");
      return;
    }
    if (!createTargetId) {
      setCreateError(
        createType === "bot" ? "还没有 Bot，请在电脑端创建" : "还没有小队，请在电脑端创建",
      );
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const result = (await client.rpc("session.create", {
        projectId: createProject,
        targetType: createType,
        targetId: createTargetId,
        ...(createName.trim() ? { name: createName.trim() } : {}),
      })) as { session: { id: string } };
      setCreateOpen(false);
      await refresh();
      useMobileStore.getState().setActiveSession(result.session.id);
      router.push(`/session/${result.session.id}`);
    } catch (err) {
      const message =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: unknown }).message)
          : "创建失败，请重试";
      setCreateError(message);
    } finally {
      setCreating(false);
    }
  }, [bots, createName, createProject, createTargetId, createType, creating, refresh, teams]);

  /** 项目 → 会话 分组（projects 里查不到的会话兜底「未分组」）。 */
  const tree = useMemo((): TreeRow[] => {
    const byProject = new Map<string, SessionSummary[]>();
    const known = new Set(projects.map((p) => p.id));
    for (const s of sessions) {
      const pid = known.has(s.session.projectId) ? s.session.projectId : "__ungrouped__";
      const list = byProject.get(pid) ?? [];
      list.push(s);
      byProject.set(pid, list);
    }
    const rows: TreeRow[] = [];
    const pushGroup = (key: string, name: string, list: SessionSummary[]): void => {
      const unreadTotal = list.reduce((n, s) => n + (unread[s.session.id] ?? 0), 0);
      rows.push({
        kind: "project",
        key: `p:${key}`,
        project: { id: key, name },
        count: list.length,
        unreadTotal,
      });
      if (collapsed[key]) return;
      // 排序：置顶优先，其余按创建时间倒序
      const sorted = [...list].sort((a, b) => {
        if (a.session.pinned !== b.session.pinned) return a.session.pinned ? -1 : 1;
        return (b.session.createdAt ?? "").localeCompare(a.session.createdAt ?? "");
      });
      for (const s of sorted) {
        rows.push({ kind: "session", key: `s:${s.session.id}`, summary: s });
      }
    };
    for (const p of projects) {
      pushGroup(p.id, p.name, byProject.get(p.id) ?? []);
    }
    const rest = byProject.get("__ungrouped__");
    if (rest && rest.length > 0) pushGroup("__ungrouped__", "未分组", rest);
    return rows;
  }, [projects, sessions, unread, collapsed]);

  const lastMessageOf = (sessionId: string): string | null => {
    const items = messages[sessionId];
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
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top"]}>
      <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <View
            style={[
              styles.dot,
              { backgroundColor: device?.online && connection === "online" ? theme.ok : theme.textDim },
            ]}
          />
          <Text style={{ color: theme.text, fontWeight: "600", fontSize: 15 }}>
            {device?.deviceName ?? "未绑定设备"}
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.createBtn, { backgroundColor: theme.primary }]}
          onPress={openCreate}
          disabled={projects.length === 0 || bots.length + teams.length === 0}
        >
          <Text style={{ color: theme.primaryText, fontSize: 13, fontWeight: "600" }}>＋ 新会话</Text>
        </TouchableOpacity>
      </View>
      <ConnectionBanner />

      <FlatList
        data={tree}
        keyExtractor={(r) => r.key}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.textDim} />
        }
        renderItem={({ item }) => {
          if (item.kind === "project") {
            const open = !collapsed[item.project.id];
            return (
              <TouchableOpacity
                style={[styles.projectRow, { backgroundColor: theme.bg, borderBottomColor: theme.border }]}
                activeOpacity={0.6}
                onPress={() =>
                  setCollapsed((prev) => ({ ...prev, [item.project.id]: !prev[item.project.id] }))
                }
              >
                <Text style={{ color: theme.textDim, fontSize: 11, width: 12 }}>{open ? "▾" : "▸"}</Text>
                <Text style={{ fontSize: 14, marginLeft: 6 }}>📁</Text>
                <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15, marginLeft: 6, flex: 1 }} numberOfLines={1}>
                  {item.project.name}
                </Text>
                {item.unreadTotal > 0 && (
                  <View style={[styles.badge, { backgroundColor: theme.danger, marginRight: 6 }]}>
                    <Text style={{ color: "#fff", fontSize: 11 }}>{item.unreadTotal}</Text>
                  </View>
                )}
                <Text style={{ color: theme.textDim, fontSize: 13 }}>{item.count}</Text>
              </TouchableOpacity>
            );
          }

          const s = item.summary;
          const u = unread[s.session.id] ?? 0;
          const pending = s.approvalPending;
          return (
            <TouchableOpacity
              style={[
                styles.sessionRow,
                {
                  backgroundColor: theme.card,
                  borderBottomColor: theme.border,
                  borderLeftWidth: 2,
                  borderLeftColor: pending ? theme.danger : "transparent",
                },
              ]}
              onPress={() => {
                useMobileStore.getState().setActiveSession(s.session.id);
                router.push(`/session/${s.session.id}`);
              }}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ color: theme.text, fontWeight: "600", fontSize: 15 }} numberOfLines={1}>
                    {s.target.name}
                  </Text>
                  <View
                    style={[
                      styles.typeTag,
                      {
                        backgroundColor:
                          s.session.targetType === "team" ? theme.card : theme.primary,
                        borderColor: theme.border,
                      },
                    ]}
                  >
                    <Text style={{ color: s.session.targetType === "team" ? theme.textDim : theme.primaryText, fontSize: 10 }}>
                      {s.session.targetType === "team" ? "小队" : "Bot"}
                    </Text>
                  </View>
                  {pending && (
                    <View style={[styles.typeTag, { backgroundColor: theme.danger, borderColor: theme.danger }]}>
                      <Text style={{ color: "#fff", fontSize: 10 }}>待审批</Text>
                    </View>
                  )}
                </View>
                <Text style={{ color: theme.textDim, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                  {lastMessageOf(s.session.id) ?? s.preview ?? "暂无消息"}
                </Text>
              </View>
              <Text style={{ color: theme.textDim, fontSize: 11, marginLeft: 8 }}>
                {relativeTime(s.session.createdAt)}
              </Text>
              {u > 0 && (
                <View style={[styles.badge, { backgroundColor: theme.danger, marginLeft: 6 }]}>
                  <Text style={{ color: "#fff", fontSize: 11 }}>{u}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <Text style={{ color: theme.textDim, textAlign: "center", marginTop: 60 }}>
            暂无会话，请在电脑端创建
          </Text>
        }
      />

      {/* 新建会话弹窗：项目 + 类型（Bot/小队）+ 对象 + 名称（可选） */}
      <Modal visible={createOpen} transparent animationType="fade" onRequestClose={() => setCreateOpen(false)}>
        <View style={styles.modalMask}>
          <View style={[styles.modalCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>新建会话</Text>

            <Text style={[styles.label, { color: theme.textDim }]}>项目</Text>
            <View style={styles.chipRow}>
              {projects.map((p) => {
                const active = p.id === createProject;
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={[
                      styles.chip,
                      { backgroundColor: active ? theme.primary : theme.bg, borderColor: theme.border },
                    ]}
                    onPress={() => setCreateProject(p.id)}
                  >
                    <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 12 }}>{p.name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.label, { color: theme.textDim }]}>类型</Text>
            <View style={styles.chipRow}>
              {(["bot", "team"] as const).map((t) => {
                const active = t === createType;
                return (
                  <TouchableOpacity
                    key={t}
                    style={[
                      styles.chip,
                      { backgroundColor: active ? theme.primary : theme.bg, borderColor: theme.border },
                    ]}
                    onPress={() => {
                      setCreateType(t);
                      const first = t === "bot" ? bots[0] : teams[0];
                      setCreateTargetId(first?.id ?? "");
                    }}
                  >
                    <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 12 }}>
                      {t === "bot" ? "Bot" : "小队"}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.label, { color: theme.textDim }]}>
              {createType === "bot" ? "选择 Bot" : "选择小队"}
            </Text>
            <View style={styles.targetList}>
              {(createType === "bot" ? bots : teams).length === 0 && (
                <Text style={{ color: theme.textDim, fontSize: 12, paddingVertical: 8 }}>
                  {createType === "bot" ? "还没有 Bot" : "还没有小队"}，请在电脑端创建
                </Text>
              )}
              {(createType === "bot" ? bots : teams).map((t: BotMeta | TeamMeta) => {
                const active = t.id === createTargetId;
                return (
                  <TouchableOpacity
                    key={t.id}
                    style={[
                      styles.targetRow,
                      { borderColor: active ? theme.primary : theme.border },
                    ]}
                    onPress={() => setCreateTargetId(t.id)}
                  >
                    <View style={[styles.targetAvatar, { backgroundColor: theme.primary }]}>
                      <Text style={{ color: theme.primaryText, fontWeight: "700", fontSize: 13 }}>
                        {t.name.slice(0, 1)}
                      </Text>
                    </View>
                    <Text style={{ color: theme.text, fontSize: 14, flex: 1 }} numberOfLines={1}>
                      {t.name}
                    </Text>
                    {active && <Text style={{ color: theme.primary, fontSize: 14 }}>✓</Text>}
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.label, { color: theme.textDim }]}>会话名称（可选，缺省用对象名）</Text>
            <TextInput
              style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
              value={createName}
              onChangeText={setCreateName}
              placeholder="如：本周排期讨论"
              placeholderTextColor={theme.textDim}
              maxLength={100}
            />

            {createError && <Text style={{ color: theme.danger, fontSize: 12, marginTop: 8 }}>{createError}</Text>}

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: theme.bg, borderColor: theme.border }]}
                onPress={() => setCreateOpen(false)}
              >
                <Text style={{ color: theme.text, fontSize: 14 }}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: theme.primary, borderColor: theme.primary, opacity: creating ? 0.6 : 1 }]}
                onPress={() => void submitCreate()}
                disabled={creating}
              >
                <Text style={{ color: theme.primaryText, fontSize: 14, fontWeight: "600" }}>
                  {creating ? "创建中…" : "创建"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 8 },
  createBtn: {
    marginLeft: "auto",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  modalMask: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  modalCard: {
    width: "100%",
    maxWidth: 420,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
  },
  label: { fontSize: 12, marginTop: 14, marginBottom: 6 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  targetList: { maxHeight: 180 },
  targetRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 6,
  },
  targetAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 18,
  },
  modalBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sessionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingLeft: 32,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  typeTag: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
});
