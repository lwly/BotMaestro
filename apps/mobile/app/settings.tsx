import { useEffect, useState } from "react";
import {
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  StyleSheet,
} from "react-native";
import { useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { themeFor } from "../src/theme";
import {
  getNotificationPref,
  setNotificationPref,
  getRelayOverride,
  setRelayOverride,
  clearRelayOverride,
} from "../src/lib/settings";

/** 设置页（F-MB-10）：通知开关、云端地址、退出登录。 */
export default function SettingsPage(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const [notifications, setNotifications] = useState(true);
  const [relayUrl, setRelayUrl] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [errorSaved, setErrorSaved] = useState<string | null>(null);

  useEffect(() => {
    void getNotificationPref().then(setNotifications);
    void getRelayOverride().then((u) => setRelayUrl(u ?? ""));
  }, []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top"]}>
      <View style={[styles.row, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={{ color: theme.primary, fontSize: 15 }}>‹ 返回</Text>
        </TouchableOpacity>
        <Text style={{ color: theme.text, fontWeight: "600", fontSize: 16 }}>设置</Text>
        <View style={{ width: 40 }} />
      </View>

      <View style={[styles.row, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <Text style={{ color: theme.text, fontSize: 15, flex: 1 }}>应用内通知</Text>
        <Switch
          value={notifications}
          onValueChange={(v) => {
            setNotifications(v);
            void setNotificationPref(v);
          }}
        />
      </View>

      <View style={[styles.row, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <Text style={{ color: theme.text, fontSize: 15 }}>外观</Text>
        <Text style={{ color: theme.textDim, fontSize: 13 }}>跟随系统</Text>
      </View>

      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.textDim, fontSize: 13, marginBottom: 8 }}>
          云端中转地址（远程部署时修改，如 ws://relay.example.com/ws）
        </Text>
        <TextInput
          style={[styles.input, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]}
          value={relayUrl}
          placeholder="ws://127.0.0.1:8790/ws"
          placeholderTextColor={theme.textDim}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(t) => {
            setRelayUrl(t);
            setSaved(null);
          }}
        />
        <TouchableOpacity
          style={[styles.saveBtn, { backgroundColor: theme.primary }]}
          onPress={() => {
            const url = relayUrl.trim();
            if (url !== "" && !/^(ws|wss|http|https):\/\/.+/.test(url)) {
              setSaved(null);
              setErrorSaved("地址需以 ws://、wss://、http:// 或 https:// 开头");
              return;
            }
            void setRelayOverride(url);
            setSaved(
              url === ""
                ? "已恢复默认云端地址（重新配对后生效）"
                : "已保存（重新配对后生效）",
            );
            setErrorSaved(null);
          }}
        >
          <Text style={{ color: theme.primaryText, fontWeight: "600" }}>保存云端地址</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.resetBtn, { borderColor: theme.border }]}
          onPress={() => {
            void clearRelayOverride();
            setRelayUrl("");
            setErrorSaved(null);
            setSaved("已恢复默认云端地址（重新配对后生效）");
          }}
        >
          <Text style={{ color: theme.textDim, fontSize: 13 }}>恢复默认（ws://127.0.0.1:8790/ws）</Text>
        </TouchableOpacity>
        {saved && <Text style={{ color: theme.ok, fontSize: 13, marginTop: 8 }}>{saved}</Text>}
        {errorSaved && <Text style={{ color: theme.danger, fontSize: 13, marginTop: 8 }}>{errorSaved}</Text>}
      </View>

      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.textDim, fontSize: 12 }}>
          BotMaestro 手机指挥端 v0.0.1 · 执行、审批与 CLI 均在电脑端本机完成，云端只做透传
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  saveBtn: {
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  resetBtn: {
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
  },
});
