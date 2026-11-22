import { createCodeBuddyDriver } from "@botmaestro/driver-codebuddy";
import { createCodexDriver } from "@botmaestro/driver-codex";
import { createCursorDriver } from "@botmaestro/driver-cursor";
import type { EngineDriver } from "@botmaestro/driver-core";
import type { EngineId, ProbeResult } from "@botmaestro/protocol";

export class DriverHost {
  private readonly drivers: Map<EngineId, EngineDriver>;

  constructor() {
    this.drivers = new Map<EngineId, EngineDriver>([
      ["cursor", createCursorDriver()],
      ["codex", createCodexDriver()],
      ["codebuddy", createCodeBuddyDriver()],
    ]);
  }

  getDriver(engine: EngineId): EngineDriver | undefined {
    return this.drivers.get(engine);
  }

  async probeAll(): Promise<ProbeResult[]> {
    const engines: EngineId[] = ["cursor", "codex", "codebuddy"];
    const results: ProbeResult[] = [];

    for (const engine of engines) {
      const driver = this.drivers.get(engine);
      if (driver) {
        results.push(await driver.probe());
      } else {
        results.push({
          engine,
          installed: false,
          version: null,
          loggedIn: null,
          detail: "Driver 未注册",
        });
      }
    }

    return results;
  }
}
