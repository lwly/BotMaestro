import { useState } from "react";
import { Text, TouchableOpacity, View, StyleSheet } from "react-native";
import { useColorScheme } from "react-native";
import { themeFor } from "../theme";
import type { ChatItem } from "../lib/store";

type Props = {
  item: Extract<ChatItem, { kind: "approval" }>;
  onDecide: (approvalId: string, decision: "allow_once" | "deny") => void;
  busy?: boolean;
};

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

/**
 * 审批卡片（F-MB-06）：命令原文完整可见（横滚防盲批）；
 * 待审批显示「允许一次 / 拒绝」，已处理折叠为状态条。
 */
export function ApprovalCard({ item, onDecide, busy }: Props): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const [expanded, setExpanded] = useState(true);

  if (item.status !== "pending") {
    const label =
      item.status === "allowed" ? "已允许" : "已拒绝";
    return (
      <View style={[styles.folded, { backgroundColor: theme.bg, borderColor: theme.border }]}>
        <Text style={{ fontSize: 12, color: theme.textDim }}>
          {label} · {item.status === "allowed" ? "✓" : "✗"}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.warn }]}>
      <TouchableOpacity onPress={() => setExpanded(!expanded)}>
        <Text style={[styles.title, { color: theme.warn }]}>需要你的批准</Text>
      </TouchableOpacity>
      {expanded && (
        <View
          style={[
            styles.codeBox,
            { backgroundColor: theme.bg, borderColor: theme.border },
          ]}
        >
          <Text selectable style={{ fontSize: 13, color: theme.text, fontFamily: "monospace" }}>
            {summarize(item.payload)}
          </Text>
        </View>
      )}
      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: theme.ok }]}
          disabled={busy}
          onPress={() => onDecide(item.approvalId, "allow_once")}
        >
          <Text style={{ color: "#fff", fontWeight: "600" }}>允许一次</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: theme.danger }]}
          disabled={busy}
          onPress={() => onDecide(item.approvalId, "deny")}
        >
          <Text style={{ color: "#fff", fontWeight: "600" }}>拒绝</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginTop: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  folded: {
    marginHorizontal: 12,
    marginTop: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
    alignItems: "center",
  },
  title: { fontSize: 14, fontWeight: "700", marginBottom: 8 },
  codeBox: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
    maxHeight: 180,
    overflow: "scroll",
  },
  actions: { flexDirection: "row", marginTop: 10, gap: 10 },
  btn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
});
