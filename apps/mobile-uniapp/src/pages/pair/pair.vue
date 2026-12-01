<script setup lang="ts">
import { onShow } from "@dcloudio/uni-app";
import { ref } from "vue";
import { useTheme } from "../../theme";
import { isContentKey } from "@botmaestro/protocol";
import { bindAndConnect } from "../../lib/connection";
import {
  resolveRelayHttpBase,
  resolveRelayHttpQuery,
  resolveRelayWsUrl,
  setRelayOverride,
} from "../../lib/settings";

/**
 * 配对页（F-MB-01）：手动输 6 位码（主路径）+ 扫码（真机增强）。
 * claim → 存本地 → 建连 → 进主 Tab。
 */
const theme = useTheme();
const code = ref("");
const contentKey = ref("");
const status = ref<"idle" | "claiming" | "connecting">("idle");
const error = ref<string | null>(null);
const relayHttpBase = ref(resolveRelayHttpBase());
const relayHttpQuery = ref(resolveRelayHttpQuery());

// 从设置页改完云端地址返回后立即生效（无需重启 App）
onShow(() => {
  relayHttpBase.value = resolveRelayHttpBase();
  relayHttpQuery.value = resolveRelayHttpQuery();
});

async function submit(): Promise<void> {
  if (code.value.length !== 6 || status.value !== "idle") return;
  if (!isContentKey(contentKey.value)) {
    error.value = "请粘贴电脑上显示的加密密钥，或改用扫码";
    return;
  }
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
        url: `${relayHttpBase.value}/pairing/claim${relayHttpQuery.value}`,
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
      relayUrl: resolveRelayWsUrl(),
      deviceId: body.deviceId,
      deviceName: body.deviceName,
      contentKey: contentKey.value,
    });
    uni.switchTab({ url: "/pages/sessions/sessions" });
  } catch {
    error.value = "网络异常，请确认与电脑端在同一网络或检查云端地址";
    status.value = "idle";
  }
}

function onKeyInput(e: unknown): void {
  const value = (e as { detail?: { value?: string } })?.detail?.value ?? "";
  contentKey.value = value.trim();
}

function onCodeInput(e: unknown): void {
  const value = (e as { detail?: { value?: string } })?.detail?.value ?? "";
  onCodeChange(value);
}

function onCodeChange(text: string): void {
  code.value = text.replace(/\D/g, "").slice(0, 6);
}

function scanPair(): void {
  uni.scanCode({
    success: (res) => {
      const raw = String(res.result ?? "").trim();
      // 电脑端二维码是 JSON：{ relayUrl, deviceId, code } —— 扫码同时带出云端地址
      try {
        const payload = JSON.parse(raw) as {
          relayUrl?: string;
          code?: string;
          contentKey?: string;
        };
        if (payload.relayUrl) {
          setRelayOverride(payload.relayUrl);
          relayHttpBase.value = resolveRelayHttpBase();
          relayHttpQuery.value = resolveRelayHttpQuery();
        }
        if (payload.contentKey) contentKey.value = payload.contentKey;
        const payloadCode = String(payload.code ?? "").replace(/\D/g, "");
        if (payloadCode.length === 6) {
          onCodeChange(payloadCode);
          if (!contentKey.value) {
            error.value = "二维码里没有加密密钥，请在电脑上重新生成";
            return;
          }
          void submit();
          return;
        }
      } catch {
        /* 非 JSON：按纯配对码处理 */
      }
      const digits = raw.replace(/\D/g, "");
      if (digits.length >= 6) {
        onCodeChange(digits.slice(-6));
      } else {
        error.value = "二维码内容不是有效配对码，请手动输入";
      }
    },
    fail: (e) => {
      // 用户主动取消扫码不算错误，不显示红字
      const msg = (e as { errMsg?: string })?.errMsg ?? "";
      if (/cancel/i.test(msg)) return;
      if (/权限|permission|denied|restricted/i.test(msg)) {
        // 相机权限被拒：引导去系统设置开启
        uni.showModal({
          title: "需要相机权限",
          content: "扫码配对需要使用相机。请在系统设置中允许 BotMaestro 访问相机。",
          confirmText: "去设置",
          success: (r) => {
            if (r.confirm) {
              // #ifdef APP-PLUS
              plus.runtime.openURL("app-settings:");
              // #endif
            }
          },
        });
        return;
      }
      error.value = "扫码失败，请检查相机权限或手动输入配对码";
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
        在电脑端「设置 → 远程指挥」生成配对码。扫码会带上加密密钥；只输数字时，把电脑上的密钥一并粘贴过来。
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
      <input
        class="keyInput"
        placeholder="加密密钥（扫码自动填入）"
        placeholder-style="color:#9aa0a6"
        :value="contentKey"
        :disabled="status !== 'idle'"
        :style="{
          color: theme.text,
          borderColor: theme.border,
          backgroundColor: theme.card,
        }"
        @input="onKeyInput"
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
  /* uni 页面 body 默认无高度，flex:1 不生效 → 内容顶到状态栏下；
     用 min-height + 状态栏安全区 padding 让内容真正垂直居中 */
  min-height: 100vh;
  box-sizing: border-box;
  align-items: center;
  justify-content: center;
  padding: calc(var(--status-bar-height) + 24px) 24px
    calc(24px + env(safe-area-inset-bottom));
}
.title {
  font-size: 30px;
  font-weight: 700;
  text-align: center;
}
.slogan {
  margin-top: 6px;
  margin-bottom: 32px;
  font-size: 14px;
  text-align: center;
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
.keyInput {
  width: 100%;
  box-sizing: border-box;
  height: 44px;
  min-height: 44px;
  border-width: 1px;
  border-style: solid;
  border-radius: 10px;
  padding: 0 16px;
  margin-top: 12px;
  font-size: 13px;
}
.codeInput {
  width: 100%;
  /* uni-input 默认 height:1.4em。border-box 再加上下 padding 会把内部 input 挤成 0 高。 */
  box-sizing: border-box;
  height: 52px;
  min-height: 52px;
  border-width: 1px;
  border-style: solid;
  border-radius: 10px;
  padding: 0 16px;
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
  border-radius: 10px;
  align-items: center;
  display: flex;
  justify-content: center;
}
.scanBtn {
  margin-top: 16px;
  padding: 8px;
}
</style>
