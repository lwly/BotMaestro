import { Text, TouchableOpacity, View, StyleSheet } from "react-native";
import { useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { themeFor } from "../../src/theme";
import { getBinding, getRelayClient, logout } from "../../src/lib/connection";
import { useMobileStore } from "../../src/lib/store";

/** 设备页（F-MB-02）：当前绑定电脑端、在线状态、解绑/重新配对。 */
export default function DevicesPage(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const device = useMobileStore((s) => s.device);
  const connection = useMobileStore((s) => s.connection);

  const unbind = async (): Promise<void> => {
    // 云端解绑：REST（凭 token），失败也本地退出（token 失效由云端重启/超时兜底）
    const client = getRelayClient();
    const binding = getBinding();
    if (client && binding) {
      try {
        const httpBase = binding.relayUrl.replace(/^ws/, "http").replace(/\/ws$/, "");
        await fetch(`${httpBase}/binding/unbind`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mobileToken: binding.mobileToken }),
        });
      } catch {
        /* 网络失败时仍本地退出 */
      }
    }
    await logout();
    router.replace("/pair");
  };

  const online = device?.online && connection === "online";

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top"]}>
      <View style={[styles.row, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <View style={[styles.avatar, { backgroundColor: online ? theme.ok : theme.textDim }]}>
          <Text style={{ color: "#fff" }}>🖥</Text>
        </View>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={{ color: theme.text, fontWeight: "600", fontSize: 15 }}>
            {device?.deviceName ?? "未绑定设备"}
          </Text>
          <Text style={{ color: theme.textDim, fontSize: 12, marginTop: 2 }}>
            {device ? (online ? "在线（Harness 运行中）" : "离线") : "尚未配对"}
          </Text>
        </View>
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: theme.primary }]}
          onPress={() => router.push("/pair")}
        >
          <Text style={{ color: theme.primaryText, fontWeight: "600" }}>+ 添加设备（重新配对）</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.danger }]}
          onPress={() => void unbind()}
        >
          <Text style={{ color: theme.danger, fontWeight: "600" }}>解绑当前设备</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: { padding: 16, gap: 12 },
  btn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
});
