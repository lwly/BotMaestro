import { CodexMockDriver } from "@botmaestro/driver-codex";
import type { EngineDriver } from "@botmaestro/driver-core";
import type { EngineId, ProbeResult } from "@botmaestro/protocol";

export class DriverHost {
  private readonly drivers: Map<EngineId, EngineDriver>;

  constructor() {
    const codex = new CodexMockDriver();
    this.drivers = new Map<EngineId, EngineDriver>([
      ["codex", codex],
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
          detail: "Driver 未注册（M0 占位）",
        });
      }
    }

    return results;
  }
}