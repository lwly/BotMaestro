import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  RefreshControl,
  Text,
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

/** 会话列表（F-MB-03）：设备在线状态头 + 项目 chips + 会话项（摘要/未读/审批红标）。 */
export default function SessionsPage(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const connection = useMobileStore((s) => s.connection);
  const device = useMobileStore((s) => s.device);
  const projects = useMobileStore((s) => s.projects);
  const sessions = useMobileStore((s) => s.sessions);
  const unread = useMobileStore((s) => s.unread);
  const messages = useMobileStore((s) => s.messages);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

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

  useEffect(() => {
    if (projectId === null && projects.length > 0) {
      setProjectId(projects[0]!.id);
    }
  }, [projects, projectId]);

  const visible = useMemo(
    () => sessions.filter((s) => !projectId || s.session.projectId === projectId),
    [sessions, projectId],
  );

  const projectUnread = (pid: string): number =>
    sessions
      .filter((s) => s.session.projectId === pid)
      .reduce((n, s) => n + (unread[s.session.id] ?? 0), 0);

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
      </View>
      <ConnectionBanner />

      <View style={[styles.projectBar, { borderBottomColor: theme.border }]}>
        {projects.map((p) => {
          const n = projectUnread(p.id);
          const active = p.id === projectId;
          return (
            <TouchableOpacity
              key={p.id}
              style={[
                styles.projectChip,
                { backgroundColor: active ? theme.primary : theme.card, borderColor: theme.border },
              ]}
              onPress={() => setProjectId(p.id)}
            >
              <Text style={{ color: active ? theme.primaryText : theme.text, fontSize: 13 }}>
                {p.name}
                {n > 0 ? ` ${n}` : ""}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <FlatList
        data={visible}
        keyExtractor={(s) => s.session.id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.textDim} />
        }
        renderItem={({ item }) => {
          const u = unread[item.session.id] ?? 0;
          return (
            <TouchableOpacity
              style={[styles.sessionRow, { backgroundColor: theme.card, borderBottomColor: theme.border }]}
              onPress={() => {
                useMobileStore.getState().setActiveSession(item.session.id);
                router.push(`/session/${item.session.id}`);
              }}
            >
              <View style={[styles.avatar, { backgroundColor: theme.primary }]}>
                <Text style={{ color: theme.primaryText, fontWeight: "700" }}>
                  {item.target.name.slice(0, 1)}
                </Text>
              </View>
              <View style={{ flex: 1, marginLeft: 10 }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ color: theme.text, fontWeight: "600", fontSize: 15 }} numberOfLines={1}>
                    {item.target.name}
                  </Text>
                  {item.session.targetType === "team" && (
                    <Text style={{ color: theme.textDim, fontSize: 11, marginLeft: 6 }}>小队</Text>
                  )}
                </View>
                <Text style={{ color: theme.textDim, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                  {lastMessageOf(item.session.id) ?? item.preview ?? "暂无消息"}
                </Text>
              </View>
              {u > 0 && (
                <View style={[styles.badge, { backgroundColor: theme.danger }]}>
                  <Text style={{ color: "#fff", fontSize: 11 }}>{u}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <Text style={{ color: theme.textDim, textAlign: "center", marginTop: 60 }}>
            {sessions.length === 0 ? "暂无会话，请在电脑端创建" : "该项目暂无会话"}
          </Text>
        }
      />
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
  projectBar: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    backgroundColor: "transparent",
    flexWrap: "wrap",
  },
  projectChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sessionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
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
