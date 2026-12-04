import { useEffect, useState } from "react";
import type { MobileDevice } from "@botmaestro/protocol";
import { fetchMobileDevices, setMobileDevicePerm, unbindMobileDevice } from "../api.js";
import { ConfirmDialog } from "./ConfirmDialog.js";

/**
 * 手机设备权限页（M2-5）：配对默认 view（只读），升级 operate 在此电脑端确认。
 */
export function MobileDevicesSection() {
  const [devices, setDevices] = useState<MobileDevice[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // 解绑设备的二次确认（V7 P1-11：替代原生 window.confirm）
  const [confirmUnbind, setConfirmUnbind] = useState<MobileDevice | null>(null);

  const reload = (): void => {
    void fetchMobileDevices()
      .then(setDevices)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "加载设备列表失败"));
  };

  useEffect(reload, []);

  const changePerm = (device: MobileDevice, perm: "view" | "operate"): void => {
    if (device.perm === perm || busyId) return;
    setBusyId(device.deviceId);
    setError(null);
    setMessage(null);
    void setMobileDevicePerm(device.deviceId, perm)
      .then(() => {
        setMessage(
          perm === "operate"
            ? `「${device.label}」已升级为可操作档（可发消息、审批、中断）`
            : `「${device.label}」已降级为只读档`,
        );
        reload();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "修改设备权限失败"))
      .finally(() => setBusyId(null));
  };

  const unbind = (device: MobileDevice): void => {
    if (busyId) return;
    setBusyId(device.deviceId);
    setError(null);
    void unbindMobileDevice(device.deviceId)
      .then(() => {
        setMessage(`已解绑「${device.label}」`);
        reload();
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "解绑失败"))
      .finally(() => setBusyId(null));
  };

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h3>手机设备</h3>
      </div>
      <p className="form-hint">
        配对默认只读（查看会话与审批请求）；升级为「可操作」需在此确认。新增 RPC
        能力默认不对手机开放。
      </p>
      {devices && devices.length === 0 && (
        <p className="form-hint">还没有已配对的手机；在「远程指挥」页生成配对码。</p>
      )}
      <div className="form-grid">
        {devices?.map((device) => (
          <div key={device.deviceId} className="pairing-box" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span>
              <strong>{device.label}</strong>
              <code> {device.deviceId}</code>
              <span className="form-hint"> 配对于 {new Date(device.pairedAt).toLocaleString()}</span>
            </span>
            <span style={{ flex: 1 }} />
            <span className={`status ${device.perm === "operate" ? "ok" : ""}`}>
              {device.perm === "operate" ? "可操作" : "只读"}
            </span>
            {device.perm === "view" ? (
              <button
                type="button"
                disabled={busyId === device.deviceId}
                onClick={() => changePerm(device, "operate")}
              >
                升级为可操作
              </button>
            ) : (
              <button
                type="button"
                className="secondary"
                disabled={busyId === device.deviceId}
                onClick={() => changePerm(device, "view")}
              >
                降级为只读
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={busyId === device.deviceId}
              onClick={() => setConfirmUnbind(device)}
            >
              解绑
            </button>
          </div>
        ))}
        {message && <p className="form-ok">{message}</p>}
        {error && <p className="form-error">{error}</p>}
      </div>
      <ConfirmDialog
        open={confirmUnbind !== null}
        title="解绑设备"
        message={
          confirmUnbind
            ? `确定解绑「${confirmUnbind.label}」？\n手机端将无法再访问本机，此操作不可恢复。`
            : ""
        }
        confirmLabel="解绑"
        busy={confirmUnbind !== null && busyId === confirmUnbind.deviceId}
        onClose={() => setConfirmUnbind(null)}
        onConfirm={() => {
          const target = confirmUnbind;
          setConfirmUnbind(null);
          if (target) unbind(target);
        }}
      />
    </section>
  );
}
