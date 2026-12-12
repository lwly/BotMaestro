import type { Server } from "node:http";
import { makeRelayFrame, parseRelayFrame, type RelayEnvelope } from "@botmaestro/protocol";
import { WebSocketServer, type WebSocket } from "ws";
import { PAIRING_TTL_MS } from "./pairing.js";
import type { RelayStore } from "./store.js";

/**
 * ws server（与 http 同端口，路径 /ws）：
 * - 首帧鉴权（desktop.hello / mobile.hello），未鉴权前的其它帧一律忽略；
 * - rpc 帧：只路由到该手机已绑定的设备，设备离线回 DEVICE_OFFLINE（硬约束，TECH §3.5）；
 * - runtime / rpc.result 帧：desktop → 该设备的所有绑定手机，纯透传不解析 event；
 * - presence：desktop 上/下线时向绑定手机广播。
 */

interface ConnState {
  role: "pending" | "desktop" | "mobile";
  deviceId?: string;
  mobileId?: string;
}

export function attachRelayWs(server: Server, store: RelayStore): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const conn = client as WebSocket & { isAlive?: boolean };
      if (conn.isAlive === false) {
        conn.terminate();
        continue;
      }
      conn.isAlive = false;
      conn.ping();
    }
  }, 30_000);
  heartbeat.unref();
  server.on("close", () => clearInterval(heartbeat));

  server.on("upgrade", (req, socket, head) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    if (pathname === "/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  // presence 广播：desktop 上下线 → 绑定手机
  store.onPresence((deviceId, deviceName, online) => {
    store.routeToDeviceMobiles(
      deviceId,
      makeRelayFrame({ kind: "presence", deviceId, deviceName, online }),
    );
  });

  wss.on("connection", (ws: WebSocket) => {
    const state: ConnState = { role: "pending" };
    const conn = ws as WebSocket & { isAlive?: boolean };
    conn.isAlive = true;
    ws.on("pong", () => {
      conn.isAlive = true;
    });

    ws.on("message", (data) => {
      const frame = parseRelayFrame(data.toString());
      if (!frame) return; // 非法帧静默丢弃
      try {
        handleFrame(store, state, ws, frame);
      } catch (err) {
        console.error("relay ws 处理帧失败", err);
      }
    });

    ws.on("close", () => {
      if (state.role === "desktop" && state.deviceId) {
        store.clearDesktopSocket(state.deviceId, ws);
      }
      if (state.role === "mobile" && state.mobileId) {
        store.removeMobileSocket(state.mobileId, ws);
      }
    });

    ws.on("error", () => {
      ws.terminate();
    });
  });
}

function handleFrame(
  store: RelayStore,
  state: ConnState,
  ws: WebSocket,
  frame: RelayEnvelope,
): void {
  // ── 未鉴权：只接受 hello ──
  if (state.role === "pending") {
    if (frame.kind === "desktop.hello") {
      if (!store.authDesktop(frame.deviceId, frame.deviceToken)) {
        ws.send(
          JSON.stringify(
            makeRelayFrame({
              kind: "desktop.ready",
              ok: false,
              error: { code: "UNAUTHORIZED", message: "设备令牌无效" },
            }),
          ),
        );
        ws.close();
        return;
      }
      if (frame.deviceName) store.setDeviceName(frame.deviceId, frame.deviceName);
      store.setDesktopSocket(frame.deviceId, ws);
      state.role = "desktop";
      state.deviceId = frame.deviceId;
      ws.send(JSON.stringify(makeRelayFrame({ kind: "desktop.ready", ok: true })));
      return;
    }

    if (frame.kind === "mobile.hello") {
      const mobile = store.mobileByToken(frame.token);
      if (!mobile) {
        ws.send(
          JSON.stringify(
            makeRelayFrame({
              kind: "rpc.result",
              id: "",
              ok: false,
              error: { code: "UNAUTHORIZED", message: "令牌无效或已解绑" },
            }),
          ),
        );
        ws.close();
        return;
      }
      state.role = "mobile";
      state.mobileId = mobile.mobileId;
      store.setMobileSocket(mobile.mobileId, ws);
      const device = store.getDevice(mobile.boundDeviceId);
      ws.send(
        JSON.stringify(
          makeRelayFrame({
            kind: "mobile.ready",
            deviceId: mobile.boundDeviceId,
            deviceName: device?.deviceName ?? "电脑端",
            online: store.desktopOnline(mobile.boundDeviceId),
          }),
        ),
      );
      return;
    }

    return; // 未鉴权的其它帧忽略
  }

  // ── desktop 已鉴权 ──
  if (state.role === "desktop" && state.deviceId) {
    const deviceId = state.deviceId;

    if (frame.kind === "pairing.created") {
      // 码由电脑端生成，云端只登记（手机 claim 时校验）。冲突则丢弃，不覆盖别人的码。
      const accepted = store.acceptPairingCode({
        code: frame.code,
        deviceId,
        expiresAt: Math.min(Date.parse(frame.expiresAt), Date.now() + PAIRING_TTL_MS),
        used: false,
      });
      if (!accepted) console.warn(`配对码冲突，已忽略 device=${deviceId}`);
      return;
    }

    if (frame.kind === "rpc.result" || frame.kind === "runtime") {
      // 纯透传给该设备的所有绑定手机
      store.routeToDeviceMobiles(deviceId, frame);
      return;
    }

    return;
  }

  // ── mobile 已鉴权 ──
  if (state.role === "mobile" && state.mobileId) {
    if (frame.kind !== "rpc") return; // 手机只允许发 rpc

    const device = store.boundDeviceOf(state.mobileId);
    if (!device) {
      store.routeToMobile(
        state.mobileId,
        makeRelayFrame({
          kind: "rpc.result",
          id: frame.id,
          ok: false,
          error: { code: "NOT_FOUND", message: "尚未绑定电脑端，请先配对" },
        }),
      );
      return;
    }
    if (!store.routeToDesktop(device.deviceId, frame)) {
      store.routeToMobile(
        state.mobileId,
        makeRelayFrame({
          kind: "rpc.result",
          id: frame.id,
          ok: false,
          error: { code: "DEVICE_OFFLINE", message: "电脑端离线，请稍后再试" },
        }),
      );
    }
  }
}
