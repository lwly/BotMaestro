import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useColorScheme } from "react-native";
import { themeFor } from "../src/theme";
import { bindAndConnect } from "../src/lib/connection";
import { getRelayOverride } from "../src/lib/settings";

/** 原型默认：本机 relay-server；远程部署时在设置页改「云端地址」。 */
const DEFAULT_RELAY_HTTP = "http://127.0.0.1:8790";

/**
 * 配对页（F-MB-01）：手动输 6 位码（主路径）+ 扫码（真机增强，web 隐藏）。
 * claim → 存 SecureStore → 建连 → 进主 Tab。
 */
export default function PairPage(): JSX.Element {
  const scheme = useColorScheme();
  const theme = themeFor(scheme);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<"idle" | "claiming" | "connecting">("idle");
  const [error, setError] = useState<string | null>(null);
  const [relayHttpBase, setRelayHttpBase] = useState(DEFAULT_RELAY_HTTP);

  const reloadRelayOverride = (): void => {
    void getRelayOverride().then((url) => {
      if (url) setRelayHttpBase(url.replace(/^ws/, "http").replace(/\/ws$/, ""));
      else setRelayHttpBase(DEFAULT_RELAY_HTTP);
    });
  };

  useEffect(() => {
    reloadRelayOverride();
  }, []);

  // 从设置页改完云端地址返回后立即生效（无需重启 App）
  useFocusEffect(reloadRelayOverride);

  const submit = async (): Promise<void> => {
    if (code.length !== 6 || status !== "idle") return;
    setError(null);
    setStatus("claiming");
    try {
      const res = await fetch(`${relayHttpBase}/pairing/claim`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, deviceName: "我的手机" }),
      });
      const body = (await res.json()) as {
        mobileToken?: string;
        deviceId?: string;
        deviceName?: string;
        error?: { message: string };
      };
      if (!res.ok || !body.mobileToken || !body.deviceId || !body.deviceName) {
        setError(body.error?.message ?? "配对失败，请检查配对码");
        setStatus("idle");
        return;
      }
      setStatus("connecting");
      await bindAndConnect({
        mobileToken: body.mobileToken,
        // claim 只返回 REST 地址；WSS 地址按端口约定推导（原型期默认 8790）
        relayUrl: relayHttpBase.replace(/^http/, "ws") + "/ws",
        deviceId: body.deviceId,
        deviceName: body.deviceName,
      });
      router.replace("/(tabs)/sessions");
    } catch {
      setError("网络异常，请确认与电脑端在同一网络或检查云端地址");
      setStatus("idle");
    }
  };

  const onCodeChange = (text: string): void => {
    setCode(text.replace(/\D/g, "").slice(0, 6));
    if (text.replace(/\D/g, "").length === 6) {
      void submit();
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Text style={[styles.title, { color: theme.text }]}>BotMaestro</Text>
      <Text style={[styles.slogan, { color: theme.textDim }]}>
        远程指挥你电脑上的 AI 团队
      </Text>

      <View style={styles.form}>
        <Text style={[styles.hint, { color: theme.textDim }]}>
          在电脑端「设置 → 远程指挥」生成配对码，输入 6 位数字完成绑定
        </Text>
        <TextInput
          style={[
            styles.codeInput,
            {
              color: theme.text,
              borderColor: theme.border,
              backgroundColor: theme.card,
            },
          ]}
          keyboardType="number-pad"
          placeholder="● ● ● ● ● ●"
          placeholderTextColor={theme.textDim}
          value={code}
          editable={status === "idle"}
          onChangeText={onCodeChange}
        />
        {status !== "idle" && (
          <View style={styles.row}>
            <ActivityIndicator color={theme.primary} />
            <Text style={{ color: theme.textDim, marginLeft: 8 }}>
              {status === "claiming" ? "正在配对…" : "正在连接电脑端…"}
            </Text>
          </View>
        )}
        {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}
        <TouchableOpacity
          style={[
            styles.primaryBtn,
            { backgroundColor: code.length === 6 ? theme.primary : theme.border },
          ]}
          disabled={code.length !== 6 || status !== "idle"}
          onPress={() => void submit()}
        >
          <Text
            style={{
              color: code.length === 6 ? theme.primaryText : theme.textDim,
              fontWeight: "600",
            }}
          >
            配对
          </Text>
        </TouchableOpacity>
        {Platform.OS !== "web" && (
          <TouchableOpacity
            style={styles.scanBtn}
            onPress={() => {
              // 增强路径：真机扫码（Expo Go / dev build）。原型期以手动输码为主。
              setError("扫码配对将在真机构建中开放，请先手动输入配对码");
            }}
          >
            <Text style={{ color: theme.primary }}>扫码配对</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={styles.scanBtn}
          onPress={() => router.push("/settings")}
        >
          <Text style={{ color: theme.textDim, fontSize: 13 }}>
            云端地址：{relayHttpBase}（点击修改）
          </Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  title: { fontSize: 32, fontWeight: "700" },
  slogan: { marginTop: 6, marginBottom: 40, fontSize: 14 },
  form: { width: "100%", maxWidth: 360, alignItems: "center" },
  hint: { fontSize: 13, textAlign: "center", marginBottom: 16, lineHeight: 20 },
  codeInput: {
    width: "100%",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 24,
    letterSpacing: 10,
    textAlign: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 12,
  },
  error: { marginTop: 12, fontSize: 13, textAlign: "center" },
  primaryBtn: {
    marginTop: 20,
    width: "100%",
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
  },
  scanBtn: { marginTop: 16, padding: 8 },
});
