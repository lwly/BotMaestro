import type { EngineSecretsStatus } from "@botmaestro/protocol";
import { fetchSettings, patchEngineApiKeys } from "../api.js";

/** Desktop preload bridge present → Electron shell. */
export function isDesktopShell(): boolean {
  return typeof window !== "undefined" && Boolean(window.botmaestroDesktop);
}

/**
 * Persist / inject Cursor API key (F-SET-05).
 * - Desktop + safeStorage: encrypted vault via IPC, then session PATCH to live Harness.
 * - Otherwise: session-only PATCH (never settings.json plaintext).
 */
export async function saveCursorApiKey(value: string): Promise<{
  mode: "keychain" | "session";
  available: boolean;
}> {
  const trimmed = value.trim();
  const desktop = window.botmaestroDesktop;

  if (desktop?.secrets) {
    const available = await desktop.secrets.isAvailable();
    if (available) {
      if (trimmed) await desktop.secrets.set("cursor", trimmed);
      else await desktop.secrets.clear("cursor");
      // Keep running Harness in sync without restart.
      await patchEngineApiKeys({ cursor: trimmed || null });
      return { mode: "keychain", available: true };
    }
  }

  await patchEngineApiKeys({ cursor: trimmed || null });
  return { mode: "session", available: false };
}

export async function loadEngineSecretsStatus(): Promise<{
  engineSecrets: EngineSecretsStatus;
  desktopKeychain: boolean;
}> {
  const settings = await fetchSettings();
  let desktopKeychain = false;
  if (window.botmaestroDesktop?.secrets) {
    desktopKeychain = await window.botmaestroDesktop.secrets.isAvailable();
  }
  return {
    engineSecrets: settings.engineSecrets ?? {},
    desktopKeychain,
  };
}
