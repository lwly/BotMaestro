import type { EngineSecretsStatus } from "@botmaestro/protocol";

export type DesktopSecretsApi = {
  isAvailable: () => Promise<boolean>;
  status: () => Promise<EngineSecretsStatus & { cursor: boolean }>;
  set: (id: "cursor", value: string) => Promise<void>;
  clear: (id: "cursor") => Promise<void>;
};

export type BotmaestroDesktopBridge = {
  platform: NodeJS.Platform;
  secrets: DesktopSecretsApi;
};

declare global {
  interface Window {
    botmaestroDesktop?: BotmaestroDesktopBridge;
  }
}

export {};
