/**
 * Shared IPC channel names for native directory picking (preload + main).
 * Keep free of electron main APIs so preload can import it safely.
 */
export const DIRECTORY_IPC = {
  pick: "botmaestro:pick-directory",
} as const;
