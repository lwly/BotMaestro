import type { RelayEnvelope } from "@botmaestro/protocol";
import {
  currentSinceMap,
  useMobileStore,
} from "./store.js";
import { MobileRelayClient } from "./relay-client.js";
import {
  clearBinding,
  loadBinding,
  saveBinding,
  type BindingInfo,
} from "./settings.js";

/**
 * 连接编排：单例 client ↔ store ↔ SecureStore。
 * _layout 启动时 ensureConnected()；配对成功后 bindAndConnect()。
 */

let client: MobileRelayClient | null = null;
let binding: BindingInfo | null = null;

export function getRelayClient(): MobileRelayClient | null {
  return client;
}

export function getBinding(): BindingInfo | null {
  return binding;
}

async function bootstrapAfterReady(): Promise<void> {
  const c = client;
  if (!c) return;
  try {
    const result = (await c.rpc("bootstrap", {})) as {
      projects?: unknown;
      sessions?: unknown;
    };
    useMobileStore.getState().applyBootstrap({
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

export async function ensureConnected(): Promise<BindingInfo | null> {
  if (client) return binding;
  const info = await loadBinding();
  if (!info) return null;
  binding = info;

  const store = useMobileStore.getState();
  const c = new MobileRelayClient(info.relayUrl);
  client = c;

  c.onStatus = (status) => useMobileStore.getState().setConnection(status);
  c.onFrame = (frame: RelayEnvelope) => {
    const s = useMobileStore.getState();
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
    void clearBinding();
  };
  c.connect(info.mobileToken);
  useMobileStore.getState().setDevice({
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
  await saveBinding(info);
  await ensureConnected();
}

/** 退出登录：断连 + 清凭据 + 清 store。 */
export async function logout(): Promise<void> {
  client?.disconnect();
  client = null;
  binding = null;
  await clearBinding();
  useMobileStore.getState().resetSessions();
  useMobileStore.getState().setDevice(null);
  useMobileStore.getState().setConnection("offline");
}
