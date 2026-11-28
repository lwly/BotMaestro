import { Text, View, StyleSheet } from "react-native";
import Markdown from "react-native-markdown-display";
import { useColorScheme } from "react-native";
import { themeFor } from "../theme";
import type { ChatItem } from "../lib/store";

type Props = {
  item: Extract<ChatItem, { kind: "user" } | { kind: "assistant" }>;
};

/** 用户/Bot 气泡；Bot 侧 Markdown 渲染，流式期间追加 delta 并显示光标。 */
export function MessageBubble({ item }: Props): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const isUser = item.kind === "user";

  return (
    <View
      style={[
        styles.row,
        { justifyContent: isUser ? "flex-end" : "flex-start" },
      ]}
    >
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: isUser ? theme.userBubble : theme.botBubble,
            borderWidth: isUser ? 0 : StyleSheet.hairlineWidth,
            borderColor: theme.border,
          },
        ]}
      >
        {isUser ? (
          <Text style={{ color: "#fff", fontSize: 15, lineHeight: 21 }}>
            {item.text}
          </Text>
        ) : (
          <>
            <Markdown
              style={{
                body: { color: theme.text, fontSize: 15, lineHeight: 21 },
                strong: { color: theme.text, fontWeight: "700" },
                code_inline: {
                  backgroundColor: theme.bg,
                  color: theme.primary,
                  fontSize: 13,
                },
                fence: {
                  backgroundColor: theme.bg,
                  color: theme.text,
                  fontSize: 13,
                },
                heading1: { color: theme.text },
                heading2: { color: theme.text },
                heading3: { color: theme.text },
                link: { color: theme.primary },
              }}
            >
              {item.text}
            </Markdown>
            {item.streaming && (
              <Text style={{ color: theme.textDim, fontSize: 13 }}>▍</Text>
            )}
            {item.failedMessage ? (
              <Text style={{ color: theme.danger, fontSize: 13, marginTop: 4 }}>
                ⚠ {item.failedMessage}
              </Text>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingHorizontal: 12, marginTop: 6 },
  bubble: {
    maxWidth: "82%",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
