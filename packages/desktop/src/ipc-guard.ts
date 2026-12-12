/**
 * IPC 来源校验（安全加固）：渲染进程内容受 Agent 输出影响（Markdown 链接、
 * 提示注入），只有 harness 本机回环 origin 的页面才允许调用暴露
 * apiToken / secrets 的敏感通道。
 */
import type { IpcMainInvokeEvent } from "electron";

/** frameUrl 是否属于任一可信 origin（精确匹配协议+主机+端口）。 */
export function isTrustedFrameUrl(
  frameUrl: string,
  trustedOrigins: readonly string[],
): boolean {
  if (!frameUrl) return false;
  let origin: string;
  try {
    origin = new URL(frameUrl).origin;
  } catch {
    return false;
  }
  return trustedOrigins.includes(origin);
}

/**
 * 生成 ipcMain.handle 用的来源守卫：event.senderFrame.url 不在可信
 * origin 列表内即抛错（IPC 调用方收到 rejected promise）。
 */
export function makeSenderGuard(
  getTrustedOrigins: () => readonly string[],
): (event: IpcMainInvokeEvent) => void {
  return (event) => {
    const frameUrl = event.senderFrame?.url ?? "";
    if (!isTrustedFrameUrl(frameUrl, getTrustedOrigins())) {
      throw new Error(`untrusted IPC sender: ${frameUrl || "(no frame url)"}`);
    }
  };
}
