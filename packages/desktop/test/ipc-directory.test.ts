import { describe, expect, it, vi } from "vitest";
import { DIRECTORY_IPC } from "../src/directory-channels.js";
import { registerDirectoryIpc, type DirectoryDialog } from "../src/ipc-directory.js";

type Handler = (payload?: unknown) => Promise<string | null>;

/** Fake ipcMain to capture the registered handler without Electron runtime. */
const handlers = new Map<string, Handler>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  },
}));

import { ipcMain } from "electron";

/** Build a fake dialog returning the given result. */
function fakeDialog(
  result: { canceled: boolean; filePaths: string[] },
): DirectoryDialog {
  return {
    showOpenDialog: () => Promise.resolve(result),
  };
}

/** Invoke the captured handler the way ipcRenderer.invoke would. */
function invokePick(): Promise<string | null> {
  const fn = handlers.get(DIRECTORY_IPC.pick);
  if (!fn) throw new Error("handler not registered");
  return fn({ sender: {} } as never);
}

describe("directory picker IPC contract", () => {
  it("exposes exactly one fixed channel", () => {
    expect(Object.values(DIRECTORY_IPC)).toEqual([
      "botmaestro:pick-directory",
    ]);
  });

  it("registers and unregisters the handler", () => {
    const unregister = registerDirectoryIpc(fakeDialog({ canceled: true, filePaths: [] }));
    expect(handlers.has(DIRECTORY_IPC.pick)).toBe(true);
    unregister();
    expect(handlers.has(DIRECTORY_IPC.pick)).toBe(false);
  });

  it("returns the first selected directory", async () => {
    const unregister = registerDirectoryIpc(
      fakeDialog({ canceled: false, filePaths: ["/tmp/demo", "/tmp/other"] }),
    );
    try {
      await expect(invokePick()).resolves.toBe("/tmp/demo");
    } finally {
      unregister();
    }
  });

  it("returns null when canceled", async () => {
    const unregister = registerDirectoryIpc(fakeDialog({ canceled: true, filePaths: [] }));
    try {
      await expect(invokePick()).resolves.toBeNull();
    } finally {
      unregister();
    }
  });

  it("returns null when selection is empty", async () => {
    const unregister = registerDirectoryIpc(fakeDialog({ canceled: false, filePaths: [] }));
    try {
      await expect(invokePick()).resolves.toBeNull();
    } finally {
      unregister();
    }
  });
});

// Keep the mocked import referenced so linters do not prune it.
void ipcMain;
