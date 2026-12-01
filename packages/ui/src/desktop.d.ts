import type { EngineSecretsStatus } from "@botmaestro/protocol";

export type DesktopSecretsApi = {
  isAvailable: () => Promise<boolean>;
  status: () => Promise<EngineSecretsStatus & { cursor: boolean }>;
  set: (id: "cursor" | "deepseek", value: string) => Promise<void>;
  clear: (id: "cursor" | "deepseek") => Promise<void>;
};

export type BotmaestroDesktopBridge = {
  platform: NodeJS.Platform;
  /** 原生文件夹选择；用户取消返回 null（仅 Electron 桥存在）。 */
  pickDirectory: () => Promise<string | null>;
  /** Harness 启动令牌。页面用它给本机 API 加请求头。 */
  getApiToken?: () => Promise<string>;
  secrets: DesktopSecretsApi;
};

declare global {
  interface Window {
    botmaestroDesktop?: BotmaestroDesktopBridge;
  }
}

export {};
