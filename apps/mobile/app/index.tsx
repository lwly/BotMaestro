import { router } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { getBinding } from "../src/lib/connection";

/** 入口重定向：有绑定 → 会话列表；无 → 配对页（等待 _layout 的 ensureConnected 完成）。 */
export default function Index(): JSX.Element {
  useEffect(() => {
    const timer = setTimeout(() => {
      router.replace(Boolean(getBinding()) ? "/(tabs)/sessions" : "/pair");
    }, 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <ActivityIndicator />
    </View>
  );
}
