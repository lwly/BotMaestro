/**
 * Electron 桥辅助函数：仅 preload 暴露了对应能力时可用。
 * 浏览器（Web）环境下始终返回 false / null，调用方需自行回退为手输。
 */

/** 是否可用原生文件夹选择（仅 Electron 桥存在时为 true）。 */
export function canPickDirectory(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.botmaestroDesktop?.pickDirectory === "function"
  );
}

/**
 * 弹出原生文件夹选择框；返回选中的绝对路径。
 * 用户取消或非 Electron 环境返回 null。
 */
export async function pickDirectory(): Promise<string | null> {
  if (!canPickDirectory()) return null;
  return window.botmaestroDesktop?.pickDirectory() ?? null;
}
