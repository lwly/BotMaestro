import { Text, View, StyleSheet } from "react-native";
import { useColorScheme } from "react-native";
import { themeFor } from "../theme";
import type { ChatItem } from "../lib/store";

type Props = {
  item: Extract<ChatItem, { kind: "tool" }>;
};

/** 工具活动条（F-MB-05）：`tool.invoked` 的 chip；失败标红。 */
export function ToolChip({ item }: Props): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);

  return (
    <View
      style={[styles.chip, { backgroundColor: theme.bg, borderColor: theme.border }]}
    >
      <Text style={{ fontSize: 12, color: item.failed ? theme.danger : theme.textDim }}>
        {item.failed ? "✗ " : "⚙ "}
        {item.summary}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    marginHorizontal: 12,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: "88%",
  },
});
