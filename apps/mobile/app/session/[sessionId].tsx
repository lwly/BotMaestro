import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  StyleSheet,
} from "react-native";
import { useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, router } from "expo-router";
import { themeFor } from "../../src/theme";
import { ConnectionBanner } from "../../src/components/ConnectionBanner";
import { MessageBubble } from "../../src/components/MessageBubble";
import { ToolChip } from "../../src/components/ToolChip";
import { ApprovalCard } from "../../src/components/ApprovalCard";
import { useMobileStore, type ChatItem } from "../../src/lib/store";
import { getRelayClient } from "../../src/lib/connection";
import type { HistoryLine } from "@botmaestro/protocol";

/**
 * 会话详情（F-MB-04~08）：历史分页 + 流式 Markdown + 审批卡片 + 停止 + 输入区。
 * 进入页面拉 history 并 events.subscribe；离开保留未读由列表页接管。
 */
export default function SessionDetailPage(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const { sessionId } = useLocalSearchParams<{ sessionId: string }>();
  const sid = String(sessionId);

  const messages = useMobileStore((s) => s.messages[sid]) ?? [];
  const busyTurn = useMobileStore((s) => s.activeTurns[sid]);
  const sessions = useMobileStore((s) => s.sessions);
  const session = sessions.find((s) => s.session.id === sid);

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const listRef = useRef<FlatList<ChatItem> | null>(null);

  const loadHistory = useCallback(
    async (before?: string): Promise<void> => {
      const client = getRelayClient();
      if (!client) return;
      try {
        const result = (await client.rpc("history", {
          sessionId: sid,
          ...(before ? { before } : {}),
          limit: 50,
        })) as { lines: HistoryLine[]; hasMore: boolean };
        setHasMore(result.hasMore);
        useMobileStore.getState().applyHistory(sid, result.lines);
        try {
          // L2：从当前水位续订，避免每次进页全量重放
          const wm = useMobileStore.getState().sseWatermark[sid] ?? "0";
          await client.rpc("events.subscribe", { since: { [sid]: wm } });
        } catch {
          /* 列表页连接层也会补订 */
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "加载历史失败");
      } finally {
        setLoading(false);
      }
    },
    [sid],
  );

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const send = async (): Promise<void> => {
    const text = input.trim();
    if (!text || busy) return;
    const client = getRelayClient();
    if (!client) {
      setNotice("云端未连接，请稍后再试");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      useMobileStore.getState().markSent(sid, text);
      setInput("");
      const result = (await client.rpc("send_message", { sessionId: sid, text })) as {
        turnId: string;
      };
      useMobileStore.getState().markBusyTurn(sid, result.turnId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  };

  const stop = async (): Promise<void> => {
    const client = getRelayClient();
    if (!client || !busyTurn) return;
    try {
      await client.rpc("interrupt", { turnId: busyTurn });
      useMobileStore.getState().markBusyTurn(sid, null);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "停止失败");
    }
  };

  const decide = async (
    approvalId: string,
    decision: "allow_once" | "deny",
  ): Promise<void> => {
    const client = getRelayClient();
    if (!client) return;
    try {
      await client.rpc("resolve_approval", { approvalId, decision });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "审批操作失败");
    }
  };

  const loadMore = useCallback((): void => {
    // 以当前水位往前翻 50 条作为 before 游标（sseId 为单调数字串）
    const wm = Number.parseInt(
      useMobileStore.getState().sseWatermark[sid] ?? "1",
      10,
    );
    const earliest = wm - 50;
    if (earliest < 1) return;
    void loadHistory(String(earliest));
  }, [sid, loadHistory]);

  const renderItem = useMemo(
    () =>
      ({ item }: { item: ChatItem }) => {
        if (item.kind === "tool") return <ToolChip item={item} />;
        if (item.kind === "approval")
          return (
            <ApprovalCard
              item={item}
              busy={busy}
              onDecide={(id, d) => void decide(id, d)}
            />
          );
        return <MessageBubble item={item} />;
      },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy],
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top"]}>
      <View style={[styles.topBar, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Text style={{ color: theme.primary, fontSize: 15 }}>‹ 返回</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.text, fontWeight: "600", fontSize: 15 }} numberOfLines={1}>
            {session?.target.name ?? "会话"}
          </Text>
          {session && session.session.targetType === "team" &&
            "memberBotIds" in session.target && (
            <Text style={{ color: theme.textDim, fontSize: 11 }}>
              队长 {session.target.name} · {String(session.target.memberBotIds.length)} 名成员
            </Text>
          )}
        </View>
        {busyTurn && (
          <TouchableOpacity
            style={[styles.stopBtn, { borderColor: theme.danger }]}
            onPress={() => void stop()}
          >
            <Text style={{ color: theme.danger, fontSize: 13 }}>停止</Text>
          </TouchableOpacity>
        )}
      </View>
      <ConnectionBanner />

      {notice && (
        <Text style={{ color: theme.warn, fontSize: 12, paddingHorizontal: 12, paddingVertical: 4 }}>
          {notice}
        </Text>
      )}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {loading ? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <ActivityIndicator color={theme.primary} />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item.key}
            renderItem={renderItem}
            onScrollToIndexFailed={() => undefined}
            onContentSizeChange={() => {
              if (listRef.current && messages.length > 0) {
                listRef.current.scrollToEnd({ animated: true });
              }
            }}
            ListHeaderComponent={
              hasMore ? (
                <TouchableOpacity onPress={loadMore} style={{ padding: 12, alignItems: "center" }}>
                  <Text style={{ color: theme.primary, fontSize: 13 }}>加载更早的消息</Text>
                </TouchableOpacity>
              ) : null
            }
            ListEmptyComponent={
              <Text style={{ color: theme.textDim, textAlign: "center", marginTop: 60 }}>
                还没有消息，发送第一条指令吧
              </Text>
            }
          />
        )}

        <View style={[styles.inputBar, { backgroundColor: theme.card, borderTopColor: theme.border }]}>
          <TextInput
            style={[styles.input, { color: theme.text, backgroundColor: theme.bg, borderColor: theme.border }]}
            placeholder={busyTurn ? "生成中…" : "输入消息…"}
            placeholderTextColor={theme.textDim}
            value={input}
            editable={!busyTurn && !busy}
            multiline
            onChangeText={setInput}
          />
          <TouchableOpacity
            style={[
              styles.sendBtn,
              {
                backgroundColor:
                  input.trim() && !busyTurn && !busy ? theme.primary : theme.border,
              },
            ]}
            disabled={!input.trim() || Boolean(busyTurn) || busy}
            onPress={() => void send()}
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme.primaryText} />
            ) : (
              <Text style={{ color: input.trim() && !busyTurn ? theme.primaryText : theme.textDim }}>
                发送
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { paddingHorizontal: 6, marginRight: 4 },
  stopBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  inputBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    maxHeight: 110,
    fontSize: 15,
  },
  sendBtn: {
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: "center",
  },
});
