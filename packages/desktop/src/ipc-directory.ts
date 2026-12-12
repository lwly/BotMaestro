/**
 * Native directory picker IPC (Electron only, renderer has no FS access).
 * Returns the selected absolute directory path, or null when the user cancels.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { DIRECTORY_IPC } from "./directory-channels.js";

export { DIRECTORY_IPC } from "./directory-channels.js";

/** Minimal dialog surface — real Electron dialog satisfies it structurally. */
export type DirectoryDialog = {
  showOpenDialog(options: {
    properties: Array<"openDirectory" | "createDirectory">;
  }): Promise<{ canceled: boolean; filePaths: string[] }>;
};

/**
 * Register the `botmaestro:pick-directory` handler.
 * Returns an unregister fn (same contract as registerSecretsIpc).
 */
export function registerDirectoryIpc(
  dialog: DirectoryDialog,
  guard?: (event: IpcMainInvokeEvent) => void,
): () => void {
  const onPick = async (
    e: IpcMainInvokeEvent,
  ): Promise<string | null> => {
    guard?.(e);
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  };

  ipcMain.handle(DIRECTORY_IPC.pick, onPick);
  return () => {
    ipcMain.removeHandler(DIRECTORY_IPC.pick);
  };
}
