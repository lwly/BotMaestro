/**
 * Minimal IPC surface for engine secrets (no arbitrary FS / shell).
 * Channels: available | status | set | clear — allowlisted secret ids only.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { SECRETS_IPC } from "./secrets-channels.js";
import {
  isEngineSecretId,
  type EngineSecretId,
  type SecretStore,
  type SecretStatus,
} from "./secret-store.js";

export { SECRETS_IPC } from "./secrets-channels.js";

export type SecretsSetPayload = { id: string; value: string };
export type SecretsClearPayload = { id: string };

export type SenderGuard = (event: IpcMainInvokeEvent) => void;

export function registerSecretsIpc(
  store: SecretStore,
  guard?: SenderGuard,
): () => void {
  const onAvailable = (e: IpcMainInvokeEvent): boolean => {
    guard?.(e);
    return store.isAvailable();
  };
  const onStatus = (e: IpcMainInvokeEvent): SecretStatus => {
    guard?.(e);
    return store.status();
  };
  const onSet = (e: IpcMainInvokeEvent, payload: SecretsSetPayload): void => {
    guard?.(e);
    const id = requireSecretId(payload?.id);
    if (typeof payload?.value !== "string") {
      throw new Error("value must be a string");
    }
    store.set(id, payload.value);
  };
  const onClear = (
    e: IpcMainInvokeEvent,
    payload: SecretsClearPayload,
  ): void => {
    guard?.(e);
    store.clear(requireSecretId(payload?.id));
  };

  ipcMain.handle(SECRETS_IPC.available, onAvailable);
  ipcMain.handle(SECRETS_IPC.status, onStatus);
  ipcMain.handle(SECRETS_IPC.set, onSet);
  ipcMain.handle(SECRETS_IPC.clear, onClear);

  return () => {
    ipcMain.removeHandler(SECRETS_IPC.available);
    ipcMain.removeHandler(SECRETS_IPC.status);
    ipcMain.removeHandler(SECRETS_IPC.set);
    ipcMain.removeHandler(SECRETS_IPC.clear);
  };
}

function requireSecretId(raw: unknown): EngineSecretId {
  if (typeof raw !== "string" || !isEngineSecretId(raw)) {
    throw new Error(`unsupported secret id: ${String(raw)}`);
  }
  return raw;
}
