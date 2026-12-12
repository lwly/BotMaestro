/* eslint-disable react-hooks/rules-of-hooks -- useMobileStore 是 zustand store，
   可在组件外任意异步函数中合法调用（非 React hook 语义） */
import type { RelayEnvelope } from "@botmaestro/protocol";
import { currentSinceMap, useMobileStore } from "./store";
import { MobileRelayClient } from "./relay-client";
import {
  clearBinding,
  loadBinding,
  resolveRelayWsUrl,
  saveBinding,
  type BindingInfo,
} from "./settings";

/**
 * 连接编排：单例 client ↔ store ↔ uni storage。
 * App.vue onLaunch 启动时 ensureConnected()；配对成功后 bindAndConnect()。
 */

let client: MobileRelayClient | null = null;
let binding: BindingInfo | null = null;

export function getRelayClient(): MobileRelayClient | null {
  return client;
}

export function getBinding(): BindingInfo | null {
  return binding;
}

/** 统一 POST：uni.request 封装（App 端无 fetch）。 */
export function httpPost(
  url: string,
  body: unknown,
): Promise<{ statusCode: number; data: unknown }> {
  return new Promise((resolve, reject) => {
    uni.request({
      url,
      method: "POST",
      header: { "content-type": "application/json" },
      data: body as Record<string, unknown>,
      success: (res) => {
        resolve({ statusCode: Number(res.statusCode), data: res.data });
      },
      fail: (err) => {
        reject(new Error(err.errMsg ?? "网络请求失败"));
      },
    });
  });
}

/** 重新拉取项目/会话列表（如首条消息后服务端自动改了会话标题）。 */
export async function refreshBootstrap(): Promise<void> {
  const c = client;
  if (!c) return;
  try {
    const result = (await c.rpc("bootstrap", {})) as {
      projects?: unknown;
      sessions?: unknown;
    };
    useMobileStore().applyBootstrap({
      projects: (result.projects ?? []) as never[],
      sessions: (result.sessions ?? []) as never[],
    });
  } catch {
    /* bootstrap 失败不阻塞：会话页进入时再拉 */
  }
}

async function bootstrapAfterReady(): Promise<void> {
  const c = client;
  if (!c) return;
  await refreshBootstrap();
  try {
    await c.rpc("events.subscribe", { since: currentSinceMap() });
  } catch {
    /* 断线时会话页重试 */
  }
}

export function ensureConnected(): BindingInfo | null {
  if (client) return binding;
  const info = loadBinding();
  if (!info) return null;
  binding = info;

  const store = useMobileStore();
  // 云端地址以「设置页覆盖值」为准（改完即生效，无需重新配对）
  const relayWsUrl = resolveRelayWsUrl();
  binding = { ...info, relayUrl: relayWsUrl };
  const c = new MobileRelayClient(relayWsUrl);
  client = c;

  c.onStatus = (status) => useMobileStore().setConnection(status);
  c.onFrame = (frame: RelayEnvelope) => {
    const s = useMobileStore();
    if (frame.kind === "runtime") {
      if (!("type" in frame.event)) return;
      s.applyRuntime(frame.sessionId, frame.sseId, frame.event);
    } else if (frame.kind === "presence") {
      s.applyPresence(frame.deviceId, frame.deviceName, frame.online);
    } else if (frame.kind === "mobile.ready") {
      // M2：使用云端下发的真实在线标志，而非固定 false
      s.setDevice({
        deviceId: frame.deviceId,
        deviceName: frame.deviceName,
        online: frame.online,
      });
    }
  };
  c.onReady = () => void bootstrapAfterReady();
  c.onUnauthorized = () => {
    // 令牌失效（被解绑/云端重启）：清凭据回配对页
    store.setUnauthorized();
    clearBinding();
  };
  c.connect(binding.mobileToken, binding.contentKey, binding.deviceId);
  useMobileStore().setDevice({
    deviceId: binding.deviceId,
    deviceName: binding.deviceName,
    online: false,
  });
  return binding;
}

/**
 * 云端地址变更后调用：已绑定时按新地址重建连接（免重新配对）。
 * 未绑定时无操作（配对页 claim 时会直接用新地址）。
 */
export function applyRelayUrlChange(): void {
  if (!client || !binding) return;
  client.disconnect();
  client = null;
  binding = { ...binding, relayUrl: resolveRelayWsUrl() };
  saveBinding(binding);
  ensureConnected();
}

/** 配对成功后调用：保存绑定并立即建连。 */
export async function bindAndConnect(info: BindingInfo): Promise<void> {
  client?.disconnect();
  client = null;
  saveBinding(info);
  ensureConnected();
}

/** 退出登录：断连 + 清凭据 + 清 store。 */
export function logout(): void {
  client?.disconnect();
  client = null;
  binding = null;
  clearBinding();
  useMobileStore().resetSessions();
  useMobileStore().setDevice(null);
  useMobileStore().setConnection("offline");
}
