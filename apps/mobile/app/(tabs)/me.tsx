import { Text, TouchableOpacity, View, StyleSheet } from "react-native";
import { useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { themeFor } from "../../src/theme";
import { useMobileStore } from "../../src/lib/store";
import { getRelayClient, getBinding, logout } from "../../src/lib/connection";

/** 我的（PRD §5.7）：设置入口、连接状态、退出登录。 */
export default function MePage(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const connection = useMobileStore((s) => s.connection);
  const device = useMobileStore((s) => s.device);

  const doLogout = async (): Promise<void> => {
    await logout();
    router.replace("/pair");
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top"]}>
      <View style={[styles.card, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>
          {device?.deviceName ?? "未绑定"}
        </Text>
        <Text style={{ color: theme.textDim, fontSize: 13, marginTop: 4 }}>
          云端连接：{connection === "online" ? "在线" : connection === "reconnecting" ? "重连中…" : "离线"}
        </Text>
        {getBinding() && (
          <Text style={{ color: theme.textDim, fontSize: 12, marginTop: 2 }}>
            云端地址：{getBinding()!.relayUrl}
          </Text>
        )}
      </View>

      <TouchableOpacity
        style={[styles.item, { backgroundColor: theme.card, borderBottomColor: theme.border }]}
        onPress={() => router.push("/settings")}
      >
        <Text style={{ color: theme.text, fontSize: 15 }}>⚙ 设置</Text>
        <Text style={{ color: theme.textDim }}>›</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.item, { backgroundColor: theme.card, marginTop: 12 }]}
        onPress={() => void doLogout()}
      >
        <Text style={{ color: theme.danger, fontSize: 15 }}>退出登录</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
