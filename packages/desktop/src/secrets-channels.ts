/** Shared IPC channel names (preload + main). Keep free of electron main APIs. */
export const SECRETS_IPC = {
  available: "botmaestro:secrets:available",
  status: "botmaestro:secrets:status",
  set: "botmaestro:secrets:set",
  clear: "botmaestro:secrets:clear",
} as const;
