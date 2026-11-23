/**
 * Preload bridge (F-DESK / M3-Keychain later).
 * contextIsolation: true — no Node APIs exposed to the renderer yet.
 */
import { contextBridge } from "electron";

contextBridge.exposeInMainWorld("botmaestroDesktop", {
  platform: process.platform,
});
