import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { EngineDriver, ProcessHost, TurnContext } from "@botmaestro/driver-core";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { CodexCliDriver } from "@botmaestro/driver-codex";
import { CursorCliDriver } from "@botmaestro/driver-cursor";
import { CodeBuddyCliDriver } from "@botmaestro/driver-codebuddy";
import { DeepSeekCliDriver } from "@botmaestro/driver-deepseek";
import { DevinCliDriver } from "@botmaestro/driver-devin";

function signalKilledHost(): ProcessHost {
  return {
    spawn: vi.fn(async () => ({
      id: "proc-test",
      pid: 123,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdin: { write: () => {}, end: () => {} },
      exit: Promise.resolve({ code: null, signal: "SIGKILL" }),
      failure: new Promise<Error>(() => {}),
      kill: async () => {},
    })),
    list: async () => [],
    replay: async () => null,
  } as unknown as ProcessHost;
}

const ctx: TurnContext = {
  threadId: "sess-signal",
  projectId: "p",
  botId: "b",
  system: "",
  userMessage: "hi",
  cwd: "/tmp",
};

describe("CLI 进程被信号终止", () => {
  it("五个驱动都发 turn.failed，不误报 turn.completed", async () => {
    const drivers: Array<(host: ProcessHost) => EngineDriver> = [
      (host) => new CodexCliDriver({}, host),
      (host) => new CursorCliDriver({}, host),
      (host) => new CodeBuddyCliDriver({}, host),
      (host) => new DeepSeekCliDriver({}, host),
      (host) => new DevinCliDriver({}, host),
    ];

    for (const makeDriver of drivers) {
      const driver = makeDriver(signalKilledHost());
      const events: RuntimeEvent[] = [];
      await driver.startTurn(ctx, (ev) => events.push(ev));
      await vi.waitFor(() => {
        expect(events.some((ev) => ev.type === "turn.failed")).toBe(true);
      });
      const failed = events.find((ev) => ev.type === "turn.failed");
      expect(failed).toMatchObject({ code: "SIGNAL_SIGKILL" });
      expect(events.some((ev) => ev.type === "turn.completed")).toBe(false);
    }
  });
});
