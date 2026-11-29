<script setup lang="ts">
import { onShow } from "@dcloudio/uni-app";
import { ref } from "vue";
import { useTheme } from "../../theme";
import { bindAndConnect } from "../../lib/connection";
import { getRelayOverride } from "../../lib/settings";

/** 原型默认：本机 relay-server；远程部署时在设置页改「云端地址」。 */
const DEFAULT_RELAY_HTTP = "http://127.0.0.1:8790";

/**
 * 配对页（F-MB-01）：手动输 6 位码（主路径）+ 扫码（真机增强）。
 * claim → 存本地 → 建连 → 进主 Tab。
 */
const theme = useTheme();
const code = ref("");
const status = ref<"idle" | "claiming" | "connecting">("idle");
const error = ref<string | null>(null);
const relayHttpBase = ref(DEFAULT_RELAY_HTTP);

function reloadRelayOverride(): void {
  const url = getRelayOverride();
  relayHttpBase.value = url
    ? url.replace(/^ws/, "http").replace(/\/ws$/, "")
    : DEFAULT_RELAY_HTTP;
}

// 从设置页改完云端地址返回后立即生效（无需重启 App）
onShow(reloadRelayOverride);

async function submit(): Promise<void> {
  if (code.value.length !== 6 || status.value !== "idle") return;
  error.value = null;
  status.value = "claiming";
  try {
    const res = await new Promise<{
      statusCode: number;
      data: {
        mobileToken?: string;
        deviceId?: string;
        deviceName?: string;
        error?: { message: string };
      };
    }>((resolve, reject) => {
      uni.request({
        url: `${relayHttpBase.value}/pairing/claim`,
        method: "POST",
        header: { "content-type": "application/json" },
        data: { code: code.value, deviceName: "我的手机" },
        success: (r) => resolve({ statusCode: Number(r.statusCode), data: r.data as object }),
        fail: (e) => reject(new Error(e.errMsg ?? "网络请求失败")),
      });
    });
    const body = res.data;
    if (
      res.statusCode < 200 ||
      res.statusCode >= 300 ||
      !body.mobileToken ||
      !body.deviceId ||
      !body.deviceName
    ) {
      error.value = body.error?.message ?? "配对失败，请检查配对码";
      status.value = "idle";
      return;
    }
    status.value = "connecting";
    await bindAndConnect({
      mobileToken: body.mobileToken,
      // claim 只返回 REST 地址；WSS 地址按端口约定推导（原型期默认 8790）
      relayUrl: relayHttpBase.value.replace(/^http/, "ws") + "/ws",
      deviceId: body.deviceId,
      deviceName: body.deviceName,
    });
    uni.switchTab({ url: "/pages/sessions/sessions" });
  } catch {
    error.value = "网络异常，请确认与电脑端在同一网络或检查云端地址";
    status.value = "idle";
  }
}

function onCodeInput(e: unknown): void {
  const value = (e as { detail?: { value?: string } })?.detail?.value ?? "";
  onCodeChange(value);
}

function onCodeChange(text: string): void {
  const digits = text.replace(/\D/g, "").slice(0, 6);
  code.value = digits;
  if (digits.length === 6) {
    void submit();
  }
}

function scanPair(): void {
  uni.scanCode({
    success: (res) => {
      const digits = String(res.result ?? "").replace(/\D/g, "");
      if (digits.length >= 6) {
        onCodeChange(digits.slice(-6));
      } else {
        error.value = "二维码内容不是有效配对码，请手动输入";
      }
    },
    fail: () => {
      error.value = "扫码取消或失败，请手动输入配对码";
    },
  });
}

function gotoSettings(): void {
  uni.navigateTo({ url: "/pages/settings/settings" });
}
</script>

<template>
  <view class="container" :style="{ backgroundColor: theme.bg }">
    <text class="title" :style="{ color: theme.text }">BotMaestro</text>
    <text class="slogan" :style="{ color: theme.textDim }">
      远程指挥你电脑上的 AI 团队
    </text>

    <view class="form">
      <text class="hint" :style="{ color: theme.textDim }">
        在电脑端「设置 → 远程指挥」生成配对码，输入 6 位数字完成绑定
      </text>
      <input
        class="codeInput"
        type="number"
        maxlength="6"
        placeholder="● ● ● ● ● ●"
        placeholder-style="color:#9aa0a6"
        :value="code"
        :disabled="status !== 'idle'"
        :style="{
          color: theme.text,
          borderColor: theme.border,
          backgroundColor: theme.card,
        }"
        @input="onCodeInput"
      />
      <view v-if="status !== 'idle'" class="row">
        <text :style="{ color: theme.textDim }">
          {{ status === "claiming" ? "正在配对…" : "正在连接电脑端…" }}
        </text>
      </view>
      <text v-if="error" class="error" :style="{ color: theme.danger }">{{ error }}</text>
      <view
        class="primaryBtn"
        :style="{
          backgroundColor: code.length === 6 ? theme.primary : theme.border,
        }"
        @click="submit()"
      >
        <text
          :style="{
            color: code.length === 6 ? theme.primaryText : theme.textDim,
            fontWeight: '600',
          }"
        >
          配对
        </text>
      </view>
      <view class="scanBtn" @click="scanPair">
        <text :style="{ color: theme.primary }">扫码配对</text>
      </view>
      <view class="scanBtn" @click="gotoSettings">
        <text :style="{ color: theme.textDim, fontSize: '13px' }">
          云端地址：{{ relayHttpBase }}（点击修改）
        </text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.container {
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.title {
  font-size: 32px;
  font-weight: 700;
}
.slogan {
  margin-top: 6px;
  margin-bottom: 40px;
  font-size: 14px;
}
.form {
  width: 100%;
  align-items: center;
}
.hint {
  font-size: 13px;
  text-align: center;
  margin-bottom: 16px;
  line-height: 20px;
}
.codeInput {
  width: 100%;
  border-width: 1px;
  border-style: solid;
  border-radius: 12px;
  padding: 12px 16px;
  font-size: 24px;
  letter-spacing: 10px;
  text-align: center;
}
.row {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-top: 12px;
}
.error {
  margin-top: 12px;
  font-size: 13px;
  text-align: center;
}
.primaryBtn {
  margin-top: 20px;
  width: 100%;
  padding: 14px 0;
  border-radius: 12px;
  align-items: center;
  display: flex;
  justify-content: center;
}
.scanBtn {
  margin-top: 16px;
  padding: 8px;
}
</style>
