import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { useColorScheme } from "react-native";
import { themeFor } from "../src/theme";
import { ensureConnected } from "../src/lib/connection";
import { useMobileStore } from "../src/lib/store";
import { router } from "expo-router";

/** 根布局：加载绑定 → 未绑定跳配对页；挂全局 Stack。 */
export default function RootLayout(): JSX.Element | null {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const unauthorized = useMobileStore((s) => s.unauthorized);

  useEffect(() => {
    void (async () => {
      const info = await ensureConnected();
      if (!info) {
        router.replace("/pair");
      }
    })();
  }, []);

  useEffect(() => {
    if (unauthorized) {
      router.replace("/pair");
    }
  }, [unauthorized]);

  // 已绑定但落在 /index 时由 index 自行重定向

  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.card },
          headerTintColor: theme.text,
          contentStyle: { backgroundColor: theme.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen
          name="(tabs)"
          options={{ headerShown: false }} // tabs 自带各页标题栏，不显示路由组名
        />
        <Stack.Screen
          name="pair"
          options={{ headerShown: false }}
          listeners={{
            beforeRemove: () => {
              /* 配对页可返回，仅首启无绑定时禁返回 */
            },
          }}
        />
        <Stack.Screen
          name="settings"
          options={{ title: "设置", headerBackTitle: "返回" }}
        />
        <Stack.Screen
          name="session/[sessionId]"
          options={{ title: "会话", headerBackTitle: "返回" }}
        />
      </Stack>
    </>
  );
}
