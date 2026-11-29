import type { RelayEnvelope } from "@botmaestro/protocol";
import { currentSinceMap, useMobileStore } from "./store";
import { MobileRelayClient } from "./relay-client";
import {
  clearBinding,
  loadBinding,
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

async function bootstrapAfterReady(): Promise<void> {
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
  const c = new MobileRelayClient(info.relayUrl);
  client = c;

  c.onStatus = (status) => useMobileStore().setConnection(status);
  c.onFrame = (frame: RelayEnvelope) => {
    const s = useMobileStore();
    if (frame.kind === "runtime") {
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
  c.connect(info.mobileToken);
  useMobileStore().setDevice({
    deviceId: info.deviceId,
    deviceName: info.deviceName,
    online: false,
  });
  return info;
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
