<script setup lang="ts">
import { computed, ref } from "vue";
import { onShow } from "@dcloudio/uni-app";
import { useScheme, useTheme } from "../../theme";
import { isContentKey } from "@botmaestro/protocol";
import { bindAndConnect } from "../../lib/connection";
import { showAppToast } from "../../lib/toast";
import {
  resolveRelayHttpBase,
  resolveRelayHttpQuery,
  resolveRelayWsUrl,
  setRelayOverride,
} from "../../lib/settings";

/**
 * 配对页（F-MB-01，V7 对齐）：英雄区 + 6 格配对码（主路径）+ 扫码（真机增强）。
 * claim → 存本地 → 建连 → 进主 Tab。协议/请求逻辑与改造前完全一致。
 */
const theme = useTheme();
const scheme = useScheme();
const code = ref("");
const codeFocus = ref(false);
const contentKey = ref("");
const status = ref<"idle" | "claiming" | "connecting">("idle");
const error = ref<string | null>(null);
const relayHttpBase = ref(resolveRelayHttpBase());
const relayHttpQuery = ref(resolveRelayHttpQuery());

// 英雄区渐变：深色径向辉光 / 浅色顶部主色晕染（V7 redesign 同款观感）
const heroBackground = computed(() => ({
  backgroundColor: theme.value.bg,
  backgroundImage:
    scheme.value === "dark"
      ? "radial-gradient(120% 90% at 50% -10%, rgba(124, 138, 255, 0.2), transparent 60%)"
      : "linear-gradient(180deg, rgba(75, 91, 216, 0.1), transparent 70%)",
}));

// 6 格展示：code 按位拆分，空位显示占位点
const codeCells = computed<string[]>(() =>
  Array.from({ length: 6 }, (_, i) => code.value[i] ?? ""),
);

/** 激活格 = 下一个待输入位（聚焦且可编辑时高亮 + 辉光）。 */
function cellStyle(index: number): Record<string, string> {
  const t = theme.value;
  const isActive =
    status.value === "idle" && codeFocus.value && index === code.value.length;
  const glow =
    scheme.value === "dark"
      ? "rgba(124, 138, 255, 0.25)"
      : "rgba(75, 91, 216, 0.25)";
  return {
    backgroundColor: isActive ? t.input : t.input,
    borderColor: isActive ? t.primary : t.border,
    boxShadow: isActive ? `0 0 0 3px ${glow}` : "none",
  };
}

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
    showAppToast("配对成功");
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
  <view class="container" :style="heroBackground">
    <!-- V7 英雄区：图标卡 + 标题 + 主色锚点 -->
    <view
      class="iconCard"
      :style="{ backgroundColor: theme.card, borderColor: theme.border }"
    >
      <text class="iconGlyph" :style="{ color: theme.accentText }">⌘</text>
    </view>
    <text class="title" :style="{ color: theme.text }">BotMaestro</text>
    <view class="anchor" :style="{ backgroundColor: theme.primary }" />
    <text class="slogan" :style="{ color: theme.textDim }">
      远程指挥你电脑上的 AI 团队
    </text>

    <view class="form">
      <text class="hint" :style="{ color: theme.textDim }">
        在电脑端「设置 → 远程指挥」生成配对码。扫码会带上加密密钥；只输数字时，把电脑上的密钥一并粘贴过来。
      </text>

      <!-- 6 格配对码：透明 input 覆盖在展示格上，保留原生键盘 / 粘贴 / 删除体验 -->
      <view class="codeWrap">
        <view class="cells">
          <view
            v-for="(char, i) in codeCells"
            :key="i"
            class="cell"
            :style="cellStyle(i)"
          >
            <text v-if="char" class="cellChar" :style="{ color: theme.text }">
              {{ char }}
            </text>
            <text v-else class="cellDot" :style="{ color: theme.textSub }">·</text>
          </view>
        </view>
        <input
          class="hiddenInput"
          type="number"
          maxlength="6"
          :value="code"
          :disabled="status !== 'idle'"
          @input="onCodeInput"
          @focus="codeFocus = true"
          @blur="codeFocus = false"
        />
      </view>

      <input
        class="keyInput"
        placeholder="加密密钥（扫码自动填入）"
        placeholder-style="color:#636b82"
        :value="contentKey"
        :disabled="status !== 'idle'"
        :style="{
          color: theme.text,
          borderColor: theme.border,
          backgroundColor: theme.input,
        }"
        @input="onKeyInput"
      />

      <view v-if="status !== 'idle'" class="row">
        <text :style="{ color: theme.textDim }">
          {{ status === "claiming" ? "正在配对…" : "正在连接电脑端…" }}
        </text>
      </view>

      <!-- 错误胶囊：dangerSoft 底 + 上浮动画 -->
      <view v-if="error" class="errPill" :style="{ backgroundColor: theme.dangerSoft }">
        <text class="errText" :style="{ color: theme.dangerText }">{{ error }}</text>
      </view>

      <view
        class="primaryBtn"
        :style="{
          backgroundColor: code.length === 6 ? theme.primary : theme.input,
          opacity: code.length === 6 || status !== 'idle' ? 1 : 0.6,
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
        <text :style="{ color: theme.accentText }">扫码配对</text>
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
.iconCard {
  width: 64px;
  height: 64px;
  border-radius: 18px;
  border-width: 1px;
  border-style: solid;
  align-items: center;
  justify-content: center;
  display: flex;
  margin-bottom: 14px;
}
.iconGlyph {
  font-size: 30px;
  font-weight: 700;
}
.title {
  font-size: 22px;
  font-weight: 700;
  text-align: center;
  letter-spacing: 0.5px;
}
.anchor {
  width: 48px;
  height: 4px;
  border-radius: 2px;
  margin-top: 8px;
}
.slogan {
  margin-top: 12px;
  margin-bottom: 28px;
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
.codeWrap {
  position: relative;
  width: 100%;
}
.cells {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
}
.cell {
  width: 46px;
  height: 54px;
  border-radius: 10px;
  border-width: 1px;
  border-style: solid;
  align-items: center;
  justify-content: center;
  display: flex;
}
.cellChar {
  font-size: 24px;
  font-weight: 700;
  font-family: monospace;
}
.cellDot {
  font-size: 18px;
}
.hiddenInput {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  font-size: 24px;
}
.row {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-top: 12px;
}
.errPill {
  margin-top: 12px;
  border-radius: 10px;
  padding: 8px 14px;
  animation: rise 0.25s ease-out;
}
.errText {
  font-size: 13px;
  text-align: center;
}
@keyframes rise {
  from {
    transform: translateY(6px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}
.primaryBtn {
  margin-top: 20px;
  width: 100%;
  min-height: 48px;
  border-radius: 12px;
  align-items: center;
  display: flex;
  justify-content: center;
}
.scanBtn {
  margin-top: 16px;
  padding: 8px;
  min-height: 44px;
  align-items: center;
  display: flex;
  justify-content: center;
}
</style>
