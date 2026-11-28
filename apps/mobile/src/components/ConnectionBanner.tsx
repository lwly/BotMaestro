import { Text, View, StyleSheet } from "react-native";
import { useColorScheme } from "react-native";
import { themeFor } from "../theme";
import { useMobileStore } from "../lib/store";

/** 顶部连接状态横幅（F-MB-09）：在线（隐藏）/ 重连中 / 离线或电脑端离线。 */
export function ConnectionBanner(): JSX.Element | null {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const connection = useMobileStore((s) => s.connection);
  const device = useMobileStore((s) => s.device);

  if (connection === "online" && device?.online) return null;

  const label =
    connection !== "online"
      ? connection === "reconnecting"
        ? "云端连接中断，正在重连…（恢复后自动补发消息）"
        : "云端未连接"
      : !device?.online
        ? "电脑端离线（Harness 未运行）"
        : null;
  if (!label) return null;

  const bg =
    connection === "online"
      ? theme.warn
      : connection === "reconnecting"
        ? theme.warn
        : theme.danger;

  return (
    <View style={[styles.banner, { backgroundColor: bg }]}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  text: { color: "#fff", fontSize: 12, textAlign: "center" },
});
