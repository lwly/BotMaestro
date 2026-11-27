import { createCodeBuddyDriver } from "@botmaestro/driver-codebuddy";
import { createCodexDriver } from "@botmaestro/driver-codex";
import { createCursorDriver } from "@botmaestro/driver-cursor";
import { createDeepSeekDriver } from "@botmaestro/driver-deepseek";
import type { EngineDriver } from "@botmaestro/driver-core";
import type { EngineId, ModelCatalog, ProbeResult } from "@botmaestro/protocol";

const ENGINE_ORDER: EngineId[] = [
  "cursor",
  "codex",
  "codebuddy",
  "deepseek",
];

export class DriverHost {
  private readonly drivers: Map<EngineId, EngineDriver>;
  /** 最近一次探测结果缓存：/health 立即返回，不被真实 CLI 探测（~10s）阻塞。 */
  private probes: ProbeResult[];
  private probing: Promise<void> | null = null;

  constructor() {
    this.drivers = new Map<EngineId, EngineDriver>([
      ["cursor", createCursorDriver()],
      ["codex", createCodexDriver()],
      ["codebuddy", createCodeBuddyDriver()],
      ["deepseek", createDeepSeekDriver()],
    ]);
    this.probes = ENGINE_ORDER.map((engine) => ({
      engine,
      installed: false,
      version: null,
      loggedIn: null,
      detail: "正在探测引擎…",
    }));
    // 启动时后台预热缓存
    void this.refreshProbes();
  }

  getDriver(engine: EngineId): EngineDriver | undefined {
    return this.drivers.get(engine);
  }

  /** /health 用：立即返回最近一次探测缓存。 */
  get cachedProbes(): ProbeResult[] {
    return this.probes;
  }

  /** 真实探测所有引擎并更新缓存；并发调用会被合并为一次。 */
  async refreshProbes(): Promise<ProbeResult[]> {
    if (this.probing) {
      await this.probing;
      return this.probes;
    }
    this.probing = (async () => {
      const results: ProbeResult[] = [];
      for (const engine of ENGINE_ORDER) {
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
      this.probes = results;
    })();
    try {
      await this.probing;
    } finally {
      this.probing = null;
    }
    return this.probes;
  }

  async listModels(engine: EngineId): Promise<ModelCatalog> {
    const driver = this.drivers.get(engine);
    if (!driver?.listModels) {
      return {
        engine,
        supported: false,
        models: null,
        detail: "Driver 未注册或未实现模型列表",
      };
    }
    return driver.listModels();
  }

  async probeAll(): Promise<ProbeResult[]> {
    return this.refreshProbes();
  }
}
