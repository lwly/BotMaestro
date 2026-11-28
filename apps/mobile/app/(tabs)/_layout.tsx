import { Tabs } from "expo-router";
import { Text } from "react-native";
import { useColorScheme } from "react-native";
import { themeFor } from "../../src/theme";

function TabIcon({ label, focused, color }: { label: string; focused: boolean; color: string }): JSX.Element {
  return (
    <Text style={{ fontSize: focused ? 13 : 12, color }}>{label}</Text>
  );
}

/** 主 Tab：会话 / 设备 / 我的（PRD §5.1）。 */
export default function TabsLayout(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.card },
        headerTintColor: theme.text,
        tabBarStyle: { backgroundColor: theme.card, borderColor: theme.border },
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.textDim,
      }}
    >
      <Tabs.Screen
        name="sessions"
        options={{
          title: "会话",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon label="💬" focused={focused} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="devices"
        options={{
          title: "设备",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon label="🖥" focused={focused} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="me"
        options={{
          title: "我的",
          tabBarIcon: ({ focused, color }) => (
            <TabIcon label="👤" focused={focused} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
