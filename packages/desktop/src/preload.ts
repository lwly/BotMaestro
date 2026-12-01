/**
 * Preload bridge — F-DESK + F-SET-05 keychain.
 * contextIsolation: true; only allowlisted secrets IPC (no FS / shell).
 */
import { contextBridge, ipcRenderer } from "electron";
import { DIRECTORY_IPC } from "./directory-channels.js";
import { SECRETS_IPC } from "./secrets-channels.js";
import type { EngineSecretId, SecretStatus } from "./secret-store.js";

contextBridge.exposeInMainWorld("botmaestroDesktop", {
  platform: process.platform,
  getApiToken: (): Promise<string> => ipcRenderer.invoke("botmaestro:api-token"),
  pickDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke(DIRECTORY_IPC.pick),
  secrets: {
    isAvailable: (): Promise<boolean> =>
      ipcRenderer.invoke(SECRETS_IPC.available),
    status: (): Promise<SecretStatus> => ipcRenderer.invoke(SECRETS_IPC.status),
    set: (id: EngineSecretId, value: string): Promise<void> =>
      ipcRenderer.invoke(SECRETS_IPC.set, { id, value }),
    clear: (id: EngineSecretId): Promise<void> =>
      ipcRenderer.invoke(SECRETS_IPC.clear, { id }),
  },
});
