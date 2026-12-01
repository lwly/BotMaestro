import { formatPromptWithHistory } from "@botmaestro/driver-core";
import { describe, expect, it } from "vitest";
import { CodexCliDriver } from "../src/cli-driver.js";
import type { TurnContext } from "@botmaestro/driver-core";
import type { RuntimeEvent } from "@botmaestro/protocol";

const ctx: TurnContext = {
  threadId: "thread-1",
  projectId: "work",
  botId: "review",
  system: "只读分析",
  userMessage: "看一下",
  cwd: "/tmp",
  history: [{ role: "user", content: "hi" }],
};

describe("CLI prompt", () => {
  it("puts the persona in front of history", () => {
    const text = formatPromptWithHistory(ctx);
    expect(text.startsWith("只读分析\n\n")).toBe(true);
    expect(text).toContain("User: hi");
    expect(text.endsWith("User: 看一下")).toBe(true);
  });

  it("emits turn.failed when the codex binary is missing", async () => {
    const driver = new CodexCliDriver({ bin: "/nonexistent/botmaestro-codex" });
    const events: RuntimeEvent[] = [];
    await driver.startTurn(ctx, (ev) => {
      events.push(ev);
    });
    const failed = await waitFor(
      () => events.find((ev) => ev.type === "turn.failed"),
      2000,
    );
    expect(failed?.type).toBe("turn.failed");
  });
});

async function waitFor<T>(read: () => T | undefined, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out");
}
