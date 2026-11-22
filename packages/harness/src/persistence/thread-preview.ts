import type { TranscriptStore } from "./transcript-store.js";

export async function threadPreview(
  store: TranscriptStore,
  threadId: string,
): Promise<string | null> {
  const lines = await store.readAll(threadId);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (line.kind === "message") {
      return line.text.slice(0, 120);
    }
    if (line.kind === "runtime") {
      const ev = line.event;
      if (ev.type === "message.delta") {
        return ev.delta.slice(0, 120);
      }
    }
  }
  return null;
}